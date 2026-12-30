import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';

export const PLUGIN_ID = 'agy-powertools-mods-memo';
export const MAX_GROUPS = 50;
export const MAX_ITEMS_PER_GROUP = 200;
export const MAX_TITLE_LEN = 120;
export const MAX_TASK_TEXT_LEN = 2000;
export const MAX_NOTE_LEN = 100_000;
export const MAX_STORE_BYTES = 2 * 1024 * 1024;
export const MIN_BODY_HEIGHT = 128;
export const MAX_BODY_HEIGHT = 580;
const VALID_TABS = new Set(['tasks', 'note']);
const RETRYABLE_RENAME_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const DEFAULT_LOCK_TIMEOUT_MS = 2500;
const DEFAULT_LOCK_STALE_MS = 10_000;
const DEFAULT_WATCH_DEBOUNCE_MS = 80;
const DEFAULT_POLL_INTERVAL_MS = 2000;
const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  if (ms > 0) Atomics.wait(SLEEP_BUF, 0, 0, Math.round(ms));
}

function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

function assertNotSymlink(targetPath) {
  let st;
  try {
    st = lstatSync(targetPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
  if (st.isSymbolicLink()) {
    const err = new Error(`Refusing to access symlink: ${targetPath}`);
    err.code = 'ESYMLINK';
    throw err;
  }
  return st;
}

function assertContainedInDir(realDir, realFile) {
  const rel = relative(
    process.platform === 'win32' ? realDir.toLowerCase() : realDir,
    process.platform === 'win32' ? realFile.toLowerCase() : realFile
  );
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Store file escapes parent directory');
  }
}

function assertSafeParentAndFileForRead(filePath) {
  const dir = dirname(filePath);
  const dirSt = assertNotSymlink(dir);
  if (!dirSt) return { status: 'missing', st: null };
  if (!dirSt.isDirectory()) {
    const err = new Error(`Store parent is not a directory: ${dir}`);
    err.code = 'ENOTDIR';
    throw err;
  }
  const realDir = realpathSync(dir);
  const fileSt = assertNotSymlink(filePath);
  if (!fileSt) return { status: 'missing', st: null };
  if (!fileSt.isFile()) {
    const err = new Error(`Store path is not a regular file: ${filePath}`);
    err.code = 'ENOTFILE';
    throw err;
  }
  assertContainedInDir(realDir, realpathSync(filePath));
  return { status: 'ok', st: fileSt };
}

function readStatSignature(filePath) {
  const checked = assertSafeParentAndFileForRead(filePath);
  if (checked.status === 'missing') return 'missing';
  const st = checked.st;
  return `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
}

function canonicalStateKey(state) {
  return JSON.stringify({
    activeTab: state.activeTab,
    collapsed: state.collapsed,
    minBodyHeight: state.minBodyHeight,
    fixedBodyHeight: state.fixedBodyHeight,
    groups: state.groups,
    note: state.note
  });
}

const RM_RETRY_OPTS = { force: true, maxRetries: 4, retryDelay: 15 };

function tryReclaimStaleLock(realDir, lockPath, staleMs) {
  const reclaimPath = join(realDir, '.memo.lock.reclaim');
  assertNotSymlink(reclaimPath);
  let fd = -1;
  try {
    fd = openSync(reclaimPath, 'wx', 0o600);
    closeSync(fd);
    fd = -1;
  } catch (err) {
    if (fd >= 0) { try { closeSync(fd); } catch {} }
    if (err?.code === 'EEXIST') {
      const rSt = assertNotSymlink(reclaimPath);
      if (rSt && rSt.isFile() && Date.now() - rSt.mtimeMs > staleMs) {
        try { rmSync(reclaimPath, RM_RETRY_OPTS); } catch {}
      }
    }
    return false;
  }
  try {
    const st = assertNotSymlink(lockPath);
    if (st && st.isFile() && Date.now() - st.mtimeMs > staleMs) {
      rmSync(lockPath, RM_RETRY_OPTS);
      return true;
    }
    return false;
  } finally {
    try { rmSync(reclaimPath, RM_RETRY_OPTS); } catch {}
  }
}

export function withStoreLock(
  filePath,
  fn,
  { timeoutMs = DEFAULT_LOCK_TIMEOUT_MS, staleMs = DEFAULT_LOCK_STALE_MS } = {}
) {
  const realDir = ensureSafeParentDir(filePath);
  const lockPath = join(realDir, '.memo.lock');
  const token = `${process.pid}:${randomUUID()}`;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let acquired = false;
  let winTransientErrors = 0;

  while (!acquired) {
    let fd = -1;
    let createdFile = false;
    try {
      assertNotSymlink(lockPath);
      fd = openSync(lockPath, 'wx', 0o600);
      createdFile = true;
      assertNotSymlink(lockPath);
      writeFileSync(fd, JSON.stringify({ pid: process.pid, token, ts: Date.now() }), 'utf8');
      closeSync(fd);
      fd = -1;
      acquired = true;
    } catch (err) {
      if (fd >= 0) { try { closeSync(fd); } catch {} }
      if (createdFile) {
        if (err?.code !== 'ESYMLINK') { try { rmSync(lockPath, RM_RETRY_OPTS); } catch {} }
        throw err;
      }
      const isWinTransient =
        process.platform === 'win32' &&
        RETRYABLE_RENAME_CODES.has(err?.code) &&
        winTransientErrors < 8 &&
        Date.now() < deadline;
      if (isWinTransient) {
        winTransientErrors += 1;
        sleepSync(15 + Math.floor(Math.random() * 25));
        continue;
      }
      if (err?.code !== 'EEXIST') throw err;
      const st = assertNotSymlink(lockPath);
      if (st && Date.now() - st.mtimeMs > staleMs) {
        if (tryReclaimStaleLock(realDir, lockPath, staleMs)) continue;
      }
      if (Date.now() >= deadline) {
        const lockErr = new Error('Memo store is busy; lock timed out');
        lockErr.code = 'ESTORELOCKED';
        throw lockErr;
      }
      sleepSync(15 + Math.floor(Math.random() * 25));
    }
  }

  try {
    return fn();
  } finally {
    try {
      const st = assertNotSymlink(lockPath);
      if (st?.isFile()) {
        const raw = readFileSync(lockPath, 'utf8');
        if (raw.includes(token)) rmSync(lockPath, RM_RETRY_OPTS);
      }
    } catch {}
  }
}

export function resolveMemoDataDir({ home = homedir() } = {}) {
  return join(home, '.gemini', 'antigravity', 'plugin_data', PLUGIN_ID);
}

export function resolveMemoFilePath(options = {}) {
  return join(resolveMemoDataDir(options), 'memo.json');
}

export function clampOptionalHeight(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(Math.min(MAX_BODY_HEIGHT, Math.max(MIN_BODY_HEIGHT, num)));
}

export function defaultMemoState(now = Date.now()) {
  return {
    version: 2,
    rev: 0,
    activeTab: 'tasks',
    collapsed: false,
    minBodyHeight: 0,
    fixedBodyHeight: 0,
    groups: [{ id: 'g_default', title: '默认清单', collapsed: false, items: [] }],
    note: '',
    updatedAt: now
  };
}

function normalizeText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n?/g, '\n').trim().slice(0, maxLen);
}

function ensureSafeParentDir(filePath) {
  const dir = dirname(filePath);
  const dirSt = assertNotSymlink(dir);
  if (dirSt) {
    if (!dirSt.isDirectory()) throw new Error(`Store parent is not a directory: ${dir}`);
  } else {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const realDir = realpathSync(dir);
  const fileSt = assertNotSymlink(filePath);
  if (fileSt) {
    if (!fileSt.isFile()) throw new Error(`Store path is not a regular file: ${filePath}`);
    assertContainedInDir(realDir, realpathSync(filePath));
  }
  return realDir;
}

export function atomicWriteJson(filePath, data, { renameFn = renameSync } = {}) {
  const realDir = ensureSafeParentDir(filePath);
  const payload = JSON.stringify(data, null, 2) + '\n';
  if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) {
    throw new Error('Memo payload exceeds storage size limit');
  }
  const tmpPath = join(realDir, `.memo.${process.pid}.${randomUUID()}.tmp`);
  let fd = -1;
  try {
    fd = openSync(tmpPath, 'wx', 0o600);
    writeFileSync(fd, payload, 'utf8');
    closeSync(fd);
    fd = -1;
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        renameFn(tmpPath, filePath);
        return;
      } catch (err) {
        lastErr = err;
        if (!RETRYABLE_RENAME_CODES.has(err?.code) || attempt === 3) throw err;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1));
      }
    }
    throw lastErr;
  } finally {
    if (fd >= 0) { try { closeSync(fd); } catch {} }
    if (existsSync(tmpPath)) { try { rmSync(tmpPath, { force: true }); } catch {} }
  }
}

function sanitizeItem(item, fallbackTime) {
  if (!item || typeof item !== 'object') return null;
  const text = normalizeText(item.text, MAX_TASK_TEXT_LEN);
  if (!text) return null;
  const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : `t_${randomUUID()}`;
  const createdAt = Number.isFinite(Number(item.createdAt)) && Number(item.createdAt) > 0
    ? Number(item.createdAt)
    : fallbackTime;
  return { id, text, done: Boolean(item.done), createdAt };
}

function sanitizeGroup(raw, fallbackTime) {
  if (!raw || typeof raw !== 'object') return null;
  const title = normalizeText(raw.title, MAX_TITLE_LEN);
  if (!title) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : `g_${randomUUID()}`;
  const seen = new Set();
  const items = [];
  if (Array.isArray(raw.items)) {
    for (const item of raw.items) {
      if (items.length >= MAX_ITEMS_PER_GROUP) break;
      const clean = sanitizeItem(item, fallbackTime);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      items.push(clean);
    }
  }
  return { id, title, collapsed: Boolean(raw.collapsed), items };
}

export function sanitizeMemoState(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return defaultMemoState(now);
  const groups = [];
  const seenGroups = new Set();
  if (Array.isArray(raw.groups)) {
    for (const g of raw.groups) {
      if (groups.length >= MAX_GROUPS) break;
      const clean = sanitizeGroup(g, now);
      if (!clean || seenGroups.has(clean.id)) continue;
      seenGroups.add(clean.id);
      groups.push(clean);
    }
  } else if (Array.isArray(raw.tasks)) {
    const migrated = sanitizeGroup({ id: 'g_default', title: '默认清单', collapsed: false, items: raw.tasks }, now);
    if (migrated) groups.push(migrated);
  } else {
    groups.push({ id: 'g_default', title: '默认清单', collapsed: false, items: [] });
  }
  const note = typeof raw.note === 'string' ? raw.note.replace(/\r\n?/g, '\n').slice(0, MAX_NOTE_LEN) : '';
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : now;
  const rev = Number.isInteger(raw.rev) && raw.rev >= 0 ? raw.rev : 0;
  return {
    version: 2,
    rev,
    activeTab: VALID_TABS.has(raw.activeTab) ? raw.activeTab : 'tasks',
    collapsed: Boolean(raw.collapsed),
    minBodyHeight: clampOptionalHeight(raw.minBodyHeight),
    fixedBodyHeight: clampOptionalHeight(raw.fixedBodyHeight),
    groups,
    note,
    updatedAt
  };
}

function readDiskRecord(filePath) {
  try {
    const checked = assertSafeParentAndFileForRead(filePath);
    if (checked.status === 'missing') {
      return { status: 'missing', state: defaultMemoState(), error: '', fileSig: 'missing', rawHash: '' };
    }
    const st = checked.st;
    if (st.size > MAX_STORE_BYTES) {
      return { status: 'read-error', state: defaultMemoState(), error: 'Store file exceeds size limit', fileSig: '', rawHash: '' };
    }
    const fileSig = `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    const rawBuf = readFileSync(filePath);
    if (rawBuf.length > MAX_STORE_BYTES) {
      return { status: 'read-error', state: defaultMemoState(), error: 'Store file exceeds size limit', fileSig: '', rawHash: '' };
    }
    const rawHash = sha256Hex(rawBuf);
    const parsed = JSON.parse(rawBuf.toString('utf8').replace(/^\uFEFF/, ''));
    return { status: 'ok', state: sanitizeMemoState(parsed), error: '', fileSig, rawHash };
  } catch (err) {
    const isSyntax = err instanceof SyntaxError;
    return {
      status: isSyntax ? 'corrupt' : 'read-error',
      state: defaultMemoState(),
      error: err?.message || 'Failed to read memo store',
      fileSig: '',
      rawHash: ''
    };
  }
}

export function loadMemoFile(filePath) {
  const { status, state, error } = readDiskRecord(filePath);
  return { status, state, error };
}

export function loadMemoState(filePath) {
  return loadMemoFile(filePath).state;
}

export function createMemoStore({
  filePath = resolveMemoFilePath(),
  writeFn = atomicWriteJson,
  watch: enableWatch = false,
  watchDebounceMs = DEFAULT_WATCH_DEBOUNCE_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  onLog = () => {}
} = {}) {
  const loaded = readDiskRecord(filePath);
  let state = loaded.state;
  let diskRev = loaded.state.rev;
  let recoveryMode = loaded.status === 'corrupt' || loaded.status === 'read-error';
  let recoveryError = loaded.error || '';
  let hasDiskFile = loaded.status !== 'missing';
  let lastDiskSig = loaded.fileSig;
  let lastDiskHash = loaded.rawHash;
  let lastStateKey = canonicalStateKey(state);
  const listeners = new Set();

  const snapshot = () => ({
    ...state,
    recoveryMode,
    recoveryError,
    groups: state.groups.map(g => ({ ...g, items: g.items.map(t => ({ ...t })) }))
  });

  const emit = () => {
    const current = snapshot();
    for (const fn of listeners) { try { fn(current); } catch {} }
    return current;
  };

  const fail = (code, error) => ({ ok: false, code, error, state: snapshot() });

  const refreshDiskMetaAfterWrite = candidate => {
    try {
      lastDiskSig = readStatSignature(filePath);
      lastDiskHash = sha256Hex(readFileSync(filePath));
    } catch {
      lastDiskSig = '';
      lastDiskHash = sha256Hex(JSON.stringify(candidate, null, 2) + '\n');
    }
  };

  const applyDiskRecord = (rec, { emitIfChanged = false } = {}) => {
    if (rec.status === 'ok') {
      if (!recoveryMode && rec.rawHash && rec.rawHash === lastDiskHash) {
        hasDiskFile = true;
        lastDiskSig = rec.fileSig;
        diskRev = Math.max(diskRev, rec.state.rev);
        return { changed: false, status: 'ok' };
      }
      const nextKey = canonicalStateKey(rec.state);
      const changed = recoveryMode || nextKey !== lastStateKey;
      hasDiskFile = true;
      lastDiskSig = rec.fileSig;
      lastDiskHash = rec.rawHash;
      diskRev = Math.max(diskRev, rec.state.rev);
      if (changed) {
        state = { ...rec.state, rev: Math.max(rec.state.rev, state.rev + 1) };
        recoveryMode = false;
        recoveryError = '';
        lastStateKey = nextKey;
        if (emitIfChanged) emit();
      }
      return { changed, status: 'ok' };
    }
    if (rec.status === 'missing') {
      if (!hasDiskFile && !recoveryMode) {
        lastDiskSig = 'missing';
        lastDiskHash = '';
        return { changed: false, status: 'missing' };
      }
      const fresh = defaultMemoState();
      const nextKey = canonicalStateKey(fresh);
      const changed = recoveryMode || nextKey !== lastStateKey;
      hasDiskFile = false;
      lastDiskSig = 'missing';
      lastDiskHash = '';
      recoveryMode = false;
      recoveryError = '';
      if (changed) {
        state = { ...fresh, rev: state.rev + 1 };
        lastStateKey = nextKey;
        if (emitIfChanged) emit();
      }
      return { changed, status: 'missing' };
    }
    const nextErr = rec.error || 'Failed to read memo store';
    const changed = !recoveryMode || recoveryError !== nextErr;
    hasDiskFile = true;
    lastDiskSig = '';
    lastDiskHash = '';
    if (changed) {
      recoveryMode = true;
      recoveryError = nextErr;
      state = { ...state, rev: state.rev + 1 };
      if (emitIfChanged) emit();
    }
    return { changed, status: rec.status };
  };

  const syncFromDisk = ({ emitIfChanged = false, forceRead = false } = {}) => {
    if (!forceRead && !recoveryMode) {
      try {
        if (readStatSignature(filePath) === lastDiskSig) {
          return { changed: false, status: hasDiskFile ? 'ok' : 'missing' };
        }
      } catch {}
    }
    return applyDiskRecord(readDiskRecord(filePath), { emitIfChanged });
  };

  const commit = (next, extra = {}) => {
    if (recoveryMode) return fail('store-corrupt', recoveryError || '数据文件损坏，已暂停写入以防覆盖原文件');
    const candidate = sanitizeMemoState({ ...next, rev: Math.max(diskRev, state.rev) + 1, updatedAt: Date.now() });
    try {
      writeFn(filePath, candidate);
    } catch (err) {
      return fail('write-failed', err?.message || '写入本地文件失败');
    }
    state = candidate;
    diskRev = candidate.rev;
    hasDiskFile = true;
    lastStateKey = canonicalStateKey(candidate);
    refreshDiskMetaAfterWrite(candidate);
    return { ok: true, ...extra, __shouldEmit: true, state: snapshot() };
  };

  const mapGroup = (groupId, updater) => {
    if (typeof groupId !== 'string' || !groupId) return fail('group-not-found', '未指定清单');
    const idx = state.groups.findIndex(g => g.id === groupId);
    if (idx < 0) return fail('group-not-found', '目标清单已不存在');
    const current = state.groups[idx];
    const updated = updater(current);
    if (updated && updated.__err) return fail(updated.__err.code, updated.__err.message);
    if (updated && updated.__noop) return { ok: true, ...(updated.extra || {}), state: snapshot() };
    if (updated === current) return { ok: true, state: snapshot() };
    const nextGroup = updated && updated.__group ? updated.__group : updated;
    const extra = updated && updated.__group ? (updated.extra || {}) : {};
    const groups = [...state.groups];
    groups[idx] = nextGroup;
    return commit({ ...state, groups }, extra);
  };

  const applyActionLocked = action => {
    if (action.type === 'resetCorruptBackup') {
      if (!recoveryMode) return { ok: true, state: snapshot() };
      try {
        if (assertNotSymlink(filePath)) {
          renameSync(filePath, `${filePath}.corrupt.${Date.now()}.bak`);
        }
        const fresh = sanitizeMemoState({ ...defaultMemoState(), rev: Math.max(diskRev, state.rev) + 1 });
        writeFn(filePath, fresh);
        state = fresh;
        diskRev = fresh.rev;
        recoveryMode = false;
        recoveryError = '';
        hasDiskFile = true;
        lastStateKey = canonicalStateKey(fresh);
        refreshDiskMetaAfterWrite(fresh);
        return { ok: true, __shouldEmit: true, state: snapshot() };
      } catch (err) {
        return fail('reset-failed', err?.message || '备份重置失败');
      }
    }
    if (recoveryMode) return fail('store-corrupt', recoveryError || '数据文件损坏，请先备份重置');

    switch (action.type) {
      case 'addGroup': {
        const title = normalizeText(action.title, MAX_TITLE_LEN);
        if (!title) return fail('empty-text', '清单名称不能为空');
        if (state.groups.length >= MAX_GROUPS) return fail('limit-reached', `最多支持 ${MAX_GROUPS} 个清单`);
        const group = { id: `g_${randomUUID()}`, title, collapsed: false, items: [] };
        return commit({ ...state, groups: [group, ...state.groups] }, { created: true, group: { ...group, items: [] } });
      }
      case 'ensureGroup': {
        const title = normalizeText(action.title, MAX_TITLE_LEN);
        if (!title) return fail('empty-text', '清单名称不能为空');
        const matches = state.groups.filter(g => g.title === title);
        if (matches.length > 1) {
          return {
            ...fail('ambiguous-group', `存在多个同名清单「${title}」，请改用清单 ID`),
            candidates: matches.map(g => ({ id: g.id, title: g.title }))
          };
        }
        if (matches.length === 1) {
          const existing = matches[0];
          return {
            ok: true,
            created: false,
            group: { ...existing, items: existing.items.map(t => ({ ...t })) },
            state: snapshot()
          };
        }
        if (state.groups.length >= MAX_GROUPS) return fail('limit-reached', `最多支持 ${MAX_GROUPS} 个清单`);
        const group = { id: `g_${randomUUID()}`, title, collapsed: false, items: [] };
        return commit({ ...state, groups: [group, ...state.groups] }, { created: true, group: { ...group, items: [] } });
      }
      case 'renameGroup': {
        const title = normalizeText(action.title, MAX_TITLE_LEN);
        if (!title) return fail('empty-text', '清单名称不能为空');
        return mapGroup(action.groupId, g => (g.title === title ? g : { ...g, title }));
      }
      case 'toggleGroupCollapsed':
        return mapGroup(action.groupId, g => ({ ...g, collapsed: !g.collapsed }));
      case 'deleteGroup': {
        if (!state.groups.some(g => g.id === action.groupId)) return fail('group-not-found', '目标清单已不存在');
        return commit({ ...state, groups: state.groups.filter(g => g.id !== action.groupId) });
      }
      case 'moveGroup': {
        const from = state.groups.findIndex(g => g.id === action.groupId);
        if (from < 0) return fail('group-not-found', '目标清单已不存在');
        if (state.groups.length < 2) return { ok: true, state: snapshot() };
        let to = from;
        if (Number.isInteger(action.toIndex)) to = Math.max(0, Math.min(state.groups.length - 1, action.toIndex));
        else if (action.direction === 'up') to = Math.max(0, from - 1);
        else if (action.direction === 'down') to = Math.min(state.groups.length - 1, from + 1);
        if (to === from) return { ok: true, state: snapshot() };
        const groups = [...state.groups];
        const [moved] = groups.splice(from, 1);
        groups.splice(to, 0, moved);
        return commit({ ...state, groups });
      }
      case 'addTask': {
        const text = normalizeText(action.text, MAX_TASK_TEXT_LEN);
        if (!text) return fail('empty-text', '事项内容不能为空');
        const dedupe = Boolean(action.dedupe);
        const appendToGroup = g => {
          if (dedupe) {
            const existing = g.items.find(t => !t.done && t.text === text);
            if (existing) {
              return { __noop: true, extra: { created: false, deduplicated: true, groupId: g.id, item: { ...existing } } };
            }
          }
          if (g.items.length >= MAX_ITEMS_PER_GROUP) {
            return { __err: { code: 'limit-reached', message: `单个清单最多 ${MAX_ITEMS_PER_GROUP} 条事项` } };
          }
          const item = { id: `t_${randomUUID()}`, text, done: false, createdAt: Date.now() };
          return {
            __group: { ...g, collapsed: false, items: [...g.items, item] },
            extra: { created: true, deduplicated: false, groupId: g.id, item: { ...item } }
          };
        };
        if (typeof action.groupId === 'string' && action.groupId.length > 0) {
          return mapGroup(action.groupId, appendToGroup);
        }
        if (typeof action.groupTitle === 'string' && action.groupTitle.trim().length > 0) {
          const targetTitle = normalizeText(action.groupTitle, MAX_TITLE_LEN);
          const matches = state.groups.filter(g => g.title === targetTitle);
          if (matches.length > 1) {
            return { ...fail('ambiguous-group', `存在多个同名清单「${targetTitle}」，请改用清单 ID`), candidates: matches.map(g => ({ id: g.id, title: g.title })) };
          }
          if (matches.length === 1) return mapGroup(matches[0].id, appendToGroup);
          if (!action.createGroup) return fail('group-not-found', `目标清单「${targetTitle}」不存在`);
          if (state.groups.length >= MAX_GROUPS) return fail('limit-reached', `最多支持 ${MAX_GROUPS} 个清单`);
          const item = { id: `t_${randomUUID()}`, text, done: false, createdAt: Date.now() };
          const group = { id: `g_${randomUUID()}`, title: targetTitle, collapsed: false, items: [item] };
          return commit(
            { ...state, groups: [group, ...state.groups] },
            { created: true, deduplicated: false, groupCreated: true, groupId: group.id, item: { ...item } }
          );
        }
        const firstId = state.groups[0]?.id;
        if (!firstId) {
          const item = { id: `t_${randomUUID()}`, text, done: false, createdAt: Date.now() };
          return commit(
            { ...state, groups: [{ id: 'g_default', title: '默认清单', collapsed: false, items: [item] }] },
            { created: true, deduplicated: false, groupCreated: true, groupId: 'g_default', item: { ...item } }
          );
        }
        return mapGroup(firstId, appendToGroup);
      }
      case 'toggleTask': {
        const id = typeof action.id === 'string' ? action.id : '';
        if (!id) return fail('item-not-found', '无效事项 ID');
        return mapGroup(action.groupId, g => (
          g.items.some(t => t.id === id)
            ? { ...g, items: g.items.map(t => (t.id === id ? { ...t, done: !t.done } : t)) }
            : { __err: { code: 'item-not-found', message: '目标事项已不存在' } }
        ));
      }
      case 'setTaskDone': {
        const id = typeof action.id === 'string' ? action.id : '';
        if (!id) return fail('item-not-found', '无效事项 ID');
        const done = Boolean(action.done);
        return mapGroup(action.groupId, g => {
          const existing = g.items.find(t => t.id === id);
          if (!existing) return { __err: { code: 'item-not-found', message: '目标事项已不存在' } };
          if (existing.done === done) {
            return { __noop: true, extra: { changed: false, groupId: g.id, item: { ...existing } } };
          }
          const updatedItem = { ...existing, done };
          return {
            __group: { ...g, items: g.items.map(t => (t.id === id ? updatedItem : t)) },
            extra: { changed: true, groupId: g.id, item: { ...updatedItem } }
          };
        });
      }
      case 'editTask': {
        const id = typeof action.id === 'string' ? action.id : '';
        const text = normalizeText(action.text, MAX_TASK_TEXT_LEN);
        if (!id || !text) return fail('empty-text', '事项内容不能为空');
        return mapGroup(action.groupId, g => (
          g.items.some(t => t.id === id)
            ? { ...g, items: g.items.map(t => (t.id === id ? { ...t, text } : t)) }
            : { __err: { code: 'item-not-found', message: '目标事项已不存在' } }
        ));
      }
      case 'deleteTask': {
        const id = typeof action.id === 'string' ? action.id : '';
        if (!id) return fail('item-not-found', '无效事项 ID');
        return mapGroup(action.groupId, g => (
          g.items.some(t => t.id === id)
            ? { __group: { ...g, items: g.items.filter(t => t.id !== id) }, extra: { deleted: true, groupId: g.id } }
            : { __noop: true, extra: { deleted: false, groupId: g.id } }
        ));
      }
      case 'clearCompleted': {
        if (typeof action.groupId === 'string' && action.groupId) {
          return mapGroup(action.groupId, g => {
            const removed = g.items.filter(t => t.done).length;
            return removed > 0
              ? { __group: { ...g, items: g.items.filter(t => !t.done) }, extra: { removed } }
              : { __noop: true, extra: { removed: 0 } };
          });
        }
        const removed = state.groups.reduce((sum, g) => sum + g.items.filter(t => t.done).length, 0);
        if (removed === 0) return { ok: true, removed: 0, state: snapshot() };
        return commit(
          { ...state, groups: state.groups.map(g => ({ ...g, items: g.items.filter(t => !t.done) })) },
          { removed }
        );
      }
      case 'setNote': {
        const nextNote = typeof action.note === 'string' ? action.note.replace(/\r\n?/g, '\n').slice(0, MAX_NOTE_LEN) : '';
        return nextNote === state.note ? { ok: true, changed: false, state: snapshot() } : commit({ ...state, note: nextNote }, { changed: true });
      }
      case 'appendNote': {
        const raw = typeof action.text === 'string' ? action.text.replace(/\r\n?/g, '\n') : '';
        const chunk = raw.trim();
        if (!chunk) return fail('empty-text', '随手记内容不能为空');
        const separator = typeof action.separator === 'string' ? action.separator.replace(/\r\n?/g, '\n') : '\n';
        if (action.dedupe) {
          const exists = chunk.includes('\n')
            ? state.note.includes(chunk)
            : state.note.split('\n').some(line => line.trim() === chunk);
          if (exists) return { ok: true, changed: false, deduplicated: true, state: snapshot() };
        }
        const nextNote = state.note ? `${state.note}${separator}${chunk}` : chunk;
        if (nextNote.length > MAX_NOTE_LEN) {
          return fail('limit-reached', `随手记长度超过上限 (${MAX_NOTE_LEN} 字)`);
        }
        return commit({ ...state, note: nextNote }, { changed: true, deduplicated: false });
      }
      case 'setTab':
        return !VALID_TABS.has(action.tab) || action.tab === state.activeTab
          ? { ok: true, state: snapshot() }
          : commit({ ...state, activeTab: action.tab });
      case 'setCollapsed': {
        const collapsed = Boolean(action.collapsed);
        return collapsed === state.collapsed ? { ok: true, state: snapshot() } : commit({ ...state, collapsed });
      }
      case 'setHeightPrefs': {
        const minBodyHeight = clampOptionalHeight(action.minBodyHeight);
        const fixedBodyHeight = clampOptionalHeight(action.fixedBodyHeight);
        if (minBodyHeight === state.minBodyHeight && fixedBodyHeight === state.fixedBodyHeight) return { ok: true, state: snapshot() };
        return commit({ ...state, minBodyHeight, fixedBodyHeight });
      }
      default:
        return fail('unknown-action', '不支持的操作类型');
    }
  };

  const applyAction = action => {
    if (!action || typeof action !== 'object') return fail('invalid-action', '无效操作');
    if (action.type === 'get') {
      syncFromDisk({ emitIfChanged: true });
      return { ok: true, state: snapshot() };
    }
    let syncedChanged = false;
    let result;
    try {
      result = withStoreLock(
        filePath,
        () => {
          const synced = syncFromDisk({ emitIfChanged: false, forceRead: true });
          syncedChanged = synced.changed;
          return applyActionLocked(action);
        },
        { timeoutMs: lockTimeoutMs }
      );
    } catch (err) {
      if (err?.code === 'ESTORELOCKED') return fail('store-locked', '备忘录正忙，请稍后重试');
      return fail('write-failed', err?.message || '锁定数据目录失败');
    }
    const shouldEmit = Boolean(result?.__shouldEmit || syncedChanged);
    if (result && '__shouldEmit' in result) delete result.__shouldEmit;
    if (shouldEmit) result = { ...result, state: emit() };
    return result;
  };

  const targetDir = dirname(filePath);
  const targetName = basename(filePath);
  let watching = false;
  let dirWatcher = null;
  let watchedDirKey = '';
  let debounceTimer = null;
  let retryTimer = null;
  let pollTimer = null;

  const isTargetEventFilename = filename => {
    if (!filename) return true;
    const name = String(filename);
    if (name.startsWith('.memo.')) return false;
    return process.platform === 'win32'
      ? name.toLowerCase() === targetName.toLowerCase()
      : name === targetName;
  };

  const closeDirWatcher = () => {
    watchedDirKey = '';
    if (!dirWatcher) return;
    try { dirWatcher.close(); } catch {}
    dirWatcher = null;
  };

  const readDirKey = () => {
    try {
      const st = assertNotSymlink(targetDir);
      if (!st || !st.isDirectory()) return '';
      return `${st.dev}:${st.ino}`;
    } catch {
      return '';
    }
  };

  const checkExternalChange = (attempt = 0) => {
    if (!watching) return;
    if (attempt === 0 && retryTimer) return;
    if (!recoveryMode && attempt === 0) {
      try {
        if (readStatSignature(filePath) === lastDiskSig) return;
      } catch {}
    }
    const rec = readDiskRecord(filePath);
    const isTransientCandidate =
      !recoveryMode &&
      (rec.status === 'corrupt' ||
        rec.status === 'read-error' ||
        (rec.status === 'missing' && hasDiskFile));
    if (isTransientCandidate && attempt < 2) {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        checkExternalChange(attempt + 1);
      }, 100);
      retryTimer.unref?.();
      return;
    }
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    const res = applyDiskRecord(rec, { emitIfChanged: true });
    if (res.changed) onLog(`reloaded external memo change (status=${res.status}, rev=${state.rev})`);
  };

  const scheduleExternalCheck = () => {
    if (!watching) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      checkExternalChange(0);
    }, Math.max(0, watchDebounceMs));
    debounceTimer.unref?.();
  };

  const attachDirWatcher = () => {
    if (!watching || dirWatcher) return;
    try {
      const dirKey = readDirKey();
      if (!dirKey) return;
      dirWatcher = watch(targetDir, { persistent: false }, (_eventType, filename) => {
        if (!watching || !isTargetEventFilename(filename)) return;
        scheduleExternalCheck();
      });
      watchedDirKey = dirKey;
      dirWatcher.on('error', () => { closeDirWatcher(); });
    } catch {
      closeDirWatcher();
    }
  };

  const startWatch = () => {
    if (watching) return;
    watching = true;
    attachDirWatcher();
    if (pollIntervalMs > 0) {
      pollTimer = setInterval(() => {
        if (!watching) return;
        const currentDirKey = readDirKey();
        if (dirWatcher && currentDirKey !== watchedDirKey) closeDirWatcher();
        if (!dirWatcher && currentDirKey) attachDirWatcher();
        checkExternalChange(0);
      }, pollIntervalMs);
      pollTimer.unref?.();
    }
  };

  const stopWatch = () => {
    watching = false;
    closeDirWatcher();
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  };

  if (enableWatch) startWatch();

  return {
    filePath,
    getState: snapshot,
    applyAction,
    syncFromDisk: () => syncFromDisk({ emitIfChanged: true, forceRead: true }),
    startWatch,
    stopWatch,
    close: stopWatch,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    }
  };
}
