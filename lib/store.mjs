import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';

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

function assertNotSymlink(targetPath) {
  if (!existsSync(targetPath)) return null;
  const st = lstatSync(targetPath);
  if (st.isSymbolicLink()) {
    const err = new Error(`Refusing to access symlink: ${targetPath}`);
    err.code = 'ESYMLINK';
    throw err;
  }
  return st;
}

function ensureSafeParentDir(filePath) {
  const dir = dirname(filePath);
  if (existsSync(dir)) {
    const st = assertNotSymlink(dir);
    if (!st.isDirectory()) throw new Error(`Store parent is not a directory: ${dir}`);
  } else {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const realDir = realpathSync(dir);
  if (existsSync(filePath)) {
    const fileSt = assertNotSymlink(filePath);
    if (!fileSt.isFile()) throw new Error(`Store path is not a regular file: ${filePath}`);
    const realFile = realpathSync(filePath);
    const rel = relative(
      process.platform === 'win32' ? realDir.toLowerCase() : realDir,
      process.platform === 'win32' ? realFile.toLowerCase() : realFile
    );
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error('Store file escapes parent directory');
    }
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

export function loadMemoFile(filePath) {
  if (!existsSync(filePath)) {
    return { status: 'missing', state: defaultMemoState(), error: '' };
  }
  try {
    const st = assertNotSymlink(filePath);
    if (!st.isFile()) return { status: 'read-error', state: defaultMemoState(), error: 'Store path is not a regular file' };
    if (st.size > MAX_STORE_BYTES) return { status: 'read-error', state: defaultMemoState(), error: 'Store file exceeds size limit' };
    const rawText = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(rawText);
    return { status: 'ok', state: sanitizeMemoState(parsed), error: '' };
  } catch (err) {
    const isSyntax = err instanceof SyntaxError;
    return {
      status: isSyntax ? 'corrupt' : 'read-error',
      state: defaultMemoState(),
      error: err?.message || 'Failed to read memo store'
    };
  }
}

export function loadMemoState(filePath) {
  return loadMemoFile(filePath).state;
}

export function createMemoStore({ filePath = resolveMemoFilePath(), writeFn = atomicWriteJson } = {}) {
  const loaded = loadMemoFile(filePath);
  let state = loaded.state;
  let recoveryMode = loaded.status === 'corrupt' || loaded.status === 'read-error';
  let recoveryError = loaded.error || '';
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

  const commit = next => {
    if (recoveryMode) return fail('store-corrupt', recoveryError || '数据文件损坏，已暂停写入以防覆盖原文件');
    const candidate = sanitizeMemoState({ ...next, rev: state.rev + 1, updatedAt: Date.now() });
    try {
      writeFn(filePath, candidate);
    } catch (err) {
      return fail('write-failed', err?.message || '写入本地文件失败');
    }
    state = candidate;
    return { ok: true, state: emit() };
  };

  const mapGroup = (groupId, updater) => {
    if (typeof groupId !== 'string' || !groupId) return fail('group-not-found', '未指定清单');
    const idx = state.groups.findIndex(g => g.id === groupId);
    if (idx < 0) return fail('group-not-found', '目标清单已不存在');
    const current = state.groups[idx];
    const updated = updater(current);
    if (updated && updated.__err) return fail(updated.__err.code, updated.__err.message);
    if (updated === current) return { ok: true, state: snapshot() };
    const groups = [...state.groups];
    groups[idx] = updated;
    return commit({ ...state, groups });
  };

  const applyAction = action => {
    if (!action || typeof action !== 'object') return fail('invalid-action', '无效操作');
    if (action.type === 'get') return { ok: true, state: snapshot() };
    if (action.type === 'resetCorruptBackup') {
      if (!recoveryMode) return { ok: true, state: snapshot() };
      try {
        if (existsSync(filePath)) {
          assertNotSymlink(filePath);
          renameSync(filePath, `${filePath}.corrupt.${Date.now()}.bak`);
        }
        const fresh = sanitizeMemoState({ ...defaultMemoState(), rev: state.rev + 1 });
        writeFn(filePath, fresh);
        state = fresh;
        recoveryMode = false;
        recoveryError = '';
        return { ok: true, state: emit() };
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
        return commit({ ...state, groups: [group, ...state.groups] });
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
        const hasExplicitGroup = typeof action.groupId === 'string' && action.groupId.length > 0;
        const item = { id: `t_${randomUUID()}`, text, done: false, createdAt: Date.now() };
        if (hasExplicitGroup) {
          return mapGroup(action.groupId, g => (
            g.items.length >= MAX_ITEMS_PER_GROUP
              ? { __err: { code: 'limit-reached', message: `单个清单最多 ${MAX_ITEMS_PER_GROUP} 条事项` } }
              : { ...g, collapsed: false, items: [...g.items, item] }
          ));
        }
        const firstId = state.groups[0]?.id;
        if (!firstId) {
          return commit({ ...state, groups: [{ id: 'g_default', title: '默认清单', collapsed: false, items: [item] }] });
        }
        return mapGroup(firstId, g => (
          g.items.length >= MAX_ITEMS_PER_GROUP
            ? { __err: { code: 'limit-reached', message: `单个清单最多 ${MAX_ITEMS_PER_GROUP} 条事项` } }
            : { ...g, collapsed: false, items: [...g.items, item] }
        ));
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
            ? { ...g, items: g.items.filter(t => t.id !== id) }
            : g
        ));
      }
      case 'clearCompleted': {
        if (typeof action.groupId === 'string' && action.groupId) {
          return mapGroup(action.groupId, g => (
            g.items.some(t => t.done) ? { ...g, items: g.items.filter(t => !t.done) } : g
          ));
        }
        if (!state.groups.some(g => g.items.some(t => t.done))) return { ok: true, state: snapshot() };
        return commit({ ...state, groups: state.groups.map(g => ({ ...g, items: g.items.filter(t => !t.done) })) });
      }
      case 'setNote': {
        const nextNote = typeof action.note === 'string' ? action.note.replace(/\r\n?/g, '\n').slice(0, MAX_NOTE_LEN) : '';
        return nextNote === state.note ? { ok: true, state: snapshot() } : commit({ ...state, note: nextNote });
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

  return {
    filePath,
    getState: snapshot,
    applyAction,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    }
  };
}
