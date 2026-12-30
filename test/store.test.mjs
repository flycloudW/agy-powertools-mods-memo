import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  atomicWriteJson,
  createMemoStore,
  loadMemoFile,
  loadMemoState,
  MAX_NOTE_LEN,
  MIN_BODY_HEIGHT,
  MAX_BODY_HEIGHT
} from '../lib/store.mjs';

function makeTempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-memo-test-'));
  return { dir, filePath: join(dir, 'memo.json') };
}

test('groups, nested items, ordering, and height persist atomically', () => {
  const { dir, filePath } = makeTempFile();
  try {
    const store = createMemoStore({ filePath });
    assert.equal(store.applyAction({ type: 'addGroup', title: '论文第二章' }).ok, true);
    const gId = store.getState().groups[0].id;
    assert.equal(store.applyAction({ type: 'addTask', groupId: gId, text: '补充表格' }).ok, true);
    assert.equal(store.applyAction({ type: 'addTask', groupId: gId, text: '校对公式' }).ok, true);
    assert.deepEqual(store.getState().groups[0].items.map(i => i.text), ['补充表格', '校对公式']);

    const itemId = store.getState().groups[0].items[0].id;
    store.applyAction({ type: 'toggleTask', groupId: gId, id: itemId });
    store.applyAction({ type: 'clearCompleted', groupId: gId });
    store.applyAction({ type: 'setHeightPrefs', minBodyHeight: 50, fixedBodyHeight: 0 });
    assert.equal(store.getState().minBodyHeight, MIN_BODY_HEIGHT);
    store.applyAction({ type: 'setHeightPrefs', minBodyHeight: 9999, fixedBodyHeight: 0 });
    assert.equal(store.getState().minBodyHeight, MAX_BODY_HEIGHT);
    store.applyAction({ type: 'setHeightPrefs', minBodyHeight: 320, fixedBodyHeight: 0 });

    store.applyAction({ type: 'addGroup', title: '清单B' });
    const idB = store.getState().groups[0].id;
    store.applyAction({ type: 'moveGroup', groupId: idB, direction: 'down' });
    assert.deepEqual(loadMemoState(filePath).groups.map(g => g.title), ['论文第二章', '清单B', '默认清单']);

    store.applyAction({ type: 'deleteGroup', groupId: idB });
    const missingRes = store.applyAction({ type: 'addTask', groupId: idB, text: '不应落入第一组' });
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.code, 'group-not-found');
    assert.equal(store.getState().groups[0].items.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('write failure does not poison memory state and retry succeeds', () => {
  const { dir, filePath } = makeTempFile();
  try {
    let shouldFail = true;
    const store = createMemoStore({
      filePath,
      writeFn: (p, data) => {
        if (shouldFail) throw new Error('ENOSPC');
        writeFileSync(p, JSON.stringify(data), 'utf8');
      }
    });
    const failed = store.applyAction({ type: 'setNote', note: '关键草稿' });
    assert.equal(failed.ok, false);
    assert.equal(failed.code, 'write-failed');
    assert.equal(store.getState().note, '');

    shouldFail = false;
    const retried = store.applyAction({ type: 'setNote', note: '关键草稿' });
    assert.equal(retried.ok, true);
    assert.equal(store.getState().note, '关键草稿');
    assert.equal(loadMemoState(filePath).note, '关键草稿');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt file is never overwritten until backed up, and UTF-8 BOM is accepted', () => {
  const { dir, filePath } = makeTempFile();
  try {
    writeFileSync(filePath, '\uFEFF' + JSON.stringify({
      version: 1,
      tasks: [{ id: 't1', text: '旧任务', done: false, createdAt: 100 }],
      note: '旧笔记'
    }), 'utf8');
    const bomLoaded = loadMemoFile(filePath);
    assert.equal(bomLoaded.status, 'ok');
    assert.equal(bomLoaded.state.groups[0].items[0].text, '旧任务');

    const rawCorrupt = '{broken json keeping user data';
    writeFileSync(filePath, rawCorrupt, 'utf8');
    const store = createMemoStore({ filePath });
    assert.equal(store.getState().recoveryMode, true);
    const blocked = store.applyAction({ type: 'setTab', tab: 'note' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'store-corrupt');
    assert.equal(readFileSync(filePath, 'utf8'), rawCorrupt);

    const reset = store.applyAction({ type: 'resetCorruptBackup' });
    assert.equal(reset.ok, true);
    assert.equal(store.getState().recoveryMode, false);
    const backups = readdirSync(dir).filter(f => f.includes('.corrupt.') && f.endsWith('.bak'));
    assert.equal(backups.length, 1);
    assert.equal(existsSync(filePath), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function waitUntil(predicate, timeoutMs = 2000, stepMs = 25) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise(r => setTimeout(r, stepMs));
  }
  return predicate();
}

test('external atomic write hot-syncs with monotonic rev even when external rev is stale, without double-emitting self writes', async () => {
  const { dir, filePath } = makeTempFile();
  const store = createMemoStore({ filePath, watch: true, watchDebounceMs: 30, pollIntervalMs: 120 });
  try {
    const events = [];
    store.subscribe(s => events.push(s));

    assert.equal(store.applyAction({ type: 'addTask', text: '本地任务' }).ok, true);
    assert.equal(store.applyAction({ type: 'setNote', note: '初始笔记' }).ok, true);
    const revBeforeExternal = store.getState().rev;
    assert.equal(events.length, 2);

    await new Promise(r => setTimeout(r, 120));
    assert.equal(events.length, 2, 'self-writes must not re-trigger watch emit');

    const diskBefore = loadMemoState(filePath);
    atomicWriteJson(filePath, {
      ...diskBefore,
      rev: 0,
      groups: [
        {
          id: 'g_default',
          title: '默认清单',
          collapsed: false,
          items: [
            ...diskBefore.groups[0].items,
            { id: 't_ext', text: '外部 AI 新增事项', done: false, createdAt: Date.now() }
          ]
        }
      ]
    });

    const synced = await waitUntil(() => store.getState().groups[0]?.items?.some(i => i.id === 't_ext'));
    assert.equal(synced, true);
    assert.ok(store.getState().rev > revBeforeExternal, 'emitted rev must advance monotonically for overview-ui');
    assert.equal(events.at(-1).groups[0].items.length, 2);
    assert.equal(loadMemoState(filePath).rev, 0, 'reload alone must not rewrite disk');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('applyAction syncs external disk writes before mutating so UI clicks never overwrite external tasks', () => {
  const { dir, filePath } = makeTempFile();
  try {
    const uiStore = createMemoStore({ filePath });
    assert.equal(uiStore.applyAction({ type: 'addTask', text: 'UI 原有事项' }).ok, true);
    const itemA = uiStore.getState().groups[0].items[0];
    const groupId = uiStore.getState().groups[0].id;

    const cliStore = createMemoStore({ filePath });
    const addExternal = cliStore.applyAction({ type: 'addTask', groupId, text: 'CLI 刚写入的事项' });
    assert.equal(addExternal.ok, true);

    const toggleRes = uiStore.applyAction({ type: 'toggleTask', groupId, id: itemA.id });
    assert.equal(toggleRes.ok, true);

    const merged = loadMemoState(filePath);
    assert.equal(merged.groups[0].items.length, 2);
    assert.equal(merged.groups[0].items[0].done, true);
    assert.equal(merged.groups[0].items[1].text, 'CLI 刚写入的事项');
    assert.equal(merged.groups[0].items[1].done, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('watch attaches lazily when parent directory is created later and syncs corrupt/recovery transitions', async () => {
  const baseDir = mkdtempSync(join(tmpdir(), 'ptmod-memo-lazy-'));
  const nestedDir = join(baseDir, 'sub');
  const filePath = join(nestedDir, 'memo.json');
  const store = createMemoStore({ filePath, watch: true, watchDebounceMs: 30, pollIntervalMs: 80 });
  try {
    const external = createMemoStore({ filePath });
    assert.equal(external.applyAction({ type: 'addTask', text: '懒创建目录后的首条事项' }).ok, true);

    const appeared = await waitUntil(() => store.getState().groups[0]?.items?.[0]?.text === '懒创建目录后的首条事项');
    assert.equal(appeared, true);

    const rawCorrupt = '{broken external write';
    writeFileSync(filePath, rawCorrupt, 'utf8');
    const enteredRecovery = await waitUntil(() => store.getState().recoveryMode === true);
    assert.equal(enteredRecovery, true);
    const blocked = store.applyAction({ type: 'setTab', tab: 'note' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'store-corrupt');
    assert.equal(readFileSync(filePath, 'utf8'), rawCorrupt);

    atomicWriteJson(filePath, {
      version: 2,
      rev: 1,
      activeTab: 'tasks',
      collapsed: false,
      minBodyHeight: 0,
      fixedBodyHeight: 0,
      groups: [{ id: 'g_default', title: '默认清单', collapsed: false, items: [{ id: 't_ok', text: '已外部修复', done: false, createdAt: 1 }] }],
      note: '',
      updatedAt: Date.now()
    });
    const recovered = await waitUntil(() => store.getState().recoveryMode === false && store.getState().groups[0]?.items?.[0]?.id === 't_ok');
    assert.equal(recovered, true);
  } finally {
    store.close();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('idempotent actions: ensureGroup, addTask(groupTitle/createGroup/dedupe), setTaskDone, appendNote', () => {
  const { dir, filePath } = makeTempFile();
  try {
    const store = createMemoStore({ filePath });
    const g1 = store.applyAction({ type: 'ensureGroup', title: 'ProjectA' });
    assert.equal(g1.ok, true);
    assert.equal(g1.created, true);
    const rev1 = g1.state.rev;

    const g2 = store.applyAction({ type: 'ensureGroup', title: 'ProjectA' });
    assert.equal(g2.ok, true);
    assert.equal(g2.created, false);
    assert.equal(g2.group.id, g1.group.id);
    assert.equal(g2.state.rev, rev1);

    const a1 = store.applyAction({ type: 'addTask', groupTitle: 'ProjectB', createGroup: true, dedupe: true, text: '上线前回归' });
    assert.equal(a1.ok, true);
    assert.equal(a1.created, true);
    assert.equal(a1.groupCreated, true);
    const revAfterAdd = a1.state.rev;

    const a2 = store.applyAction({ type: 'addTask', groupTitle: 'ProjectB', createGroup: true, dedupe: true, text: '上线前回归' });
    assert.equal(a2.ok, true);
    assert.equal(a2.created, false);
    assert.equal(a2.deduplicated, true);
    assert.equal(a2.item.id, a1.item.id);
    assert.equal(a2.state.rev, revAfterAdd);

    const d1 = store.applyAction({ type: 'setTaskDone', groupId: a1.groupId, id: a1.item.id, done: true });
    assert.equal(d1.ok, true);
    assert.equal(d1.changed, true);
    const d2 = store.applyAction({ type: 'setTaskDone', groupId: a1.groupId, id: a1.item.id, done: true });
    assert.equal(d2.ok, true);
    assert.equal(d2.changed, false);

    const a3 = store.applyAction({ type: 'addTask', groupTitle: 'ProjectB', dedupe: true, text: '上线前回归' });
    assert.equal(a3.ok, true);
    assert.equal(a3.created, true, 'completed item should not block adding a fresh pending task');

    const n1 = store.applyAction({ type: 'appendNote', text: 'line-1', dedupe: true });
    assert.equal(n1.ok, true);
    assert.equal(n1.changed, true);
    const n2 = store.applyAction({ type: 'appendNote', text: 'line-1', dedupe: true });
    assert.equal(n2.ok, true);
    assert.equal(n2.changed, false);
    assert.equal(n2.deduplicated, true);

    assert.equal(store.applyAction({ type: 'setNote', note: 'x'.repeat(MAX_NOTE_LEN - 2) }).ok, true);
    const overflow = store.applyAction({ type: 'appendNote', text: 'too-long' });
    assert.equal(overflow.ok, false);
    assert.equal(overflow.code, 'limit-reached');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('lockfile times out cleanly while actively held and reclaims stale locks', () => {
  const { dir, filePath } = makeTempFile();
  try {
    const lockPath = join(dir, '.memo.lock');
    writeFileSync(lockPath, JSON.stringify({ pid: 999999, token: 'foreign', ts: Date.now() }), 'utf8');
    const busyStore = createMemoStore({ filePath, lockTimeoutMs: 120 });
    const busyRes = busyStore.applyAction({ type: 'addTask', text: '应超时返回忙碌' });
    assert.equal(busyRes.ok, false);
    assert.equal(busyRes.code, 'store-locked');

    const oldTime = new Date(Date.now() - 30_000);
    utimesSync(lockPath, oldTime, oldTime);
    const okRes = busyStore.applyAction({ type: 'addTask', text: '回收过期锁后写入成功' });
    assert.equal(okRes.ok, true);
    assert.equal(existsSync(lockPath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureGroup rejects ambiguous duplicate titles consistently with addTask', () => {
  const { dir, filePath } = makeTempFile();
  try {
    const store = createMemoStore({ filePath });
    assert.equal(store.applyAction({ type: 'addGroup', title: 'Dup' }).ok, true);
    assert.equal(store.applyAction({ type: 'addGroup', title: 'Dup' }).ok, true);
    const res = store.applyAction({ type: 'ensureGroup', title: 'Dup' });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'ambiguous-group');
    assert.equal(res.candidates.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('symlinked or junction parent directory is rejected on read', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-memo-parentsym-'));
  const realTargetDir = mkdtempSync(join(tmpdir(), 'ptmod-memo-real-'));
  try {
    writeFileSync(join(realTargetDir, 'memo.json'), JSON.stringify({ version: 2, groups: [] }), 'utf8');
    const linkParent = join(dir, 'linked-parent');
    try {
      symlinkSync(realTargetDir, linkParent, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (err) {
      if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EACCES')) {
        t.skip('Windows environment lacks symlink/junction privilege');
        return;
      }
      throw err;
    }
    const parentLoaded = loadMemoFile(join(linkParent, 'memo.json'));
    assert.equal(parentLoaded.status, 'read-error');
    assert.match(parentLoaded.error, /symlink/i);
  } finally {
    rmSync(realTargetDir, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dangling symlinks on memo.json and .memo.lock are rejected', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-memo-sym-'));
  try {
    const danglingMemo = join(dir, 'memo.json');
    try {
      symlinkSync(join(dir, 'nonexistent-target.json'), danglingMemo);
    } catch (err) {
      if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EACCES')) {
        t.skip('Windows environment lacks file symlink creation privilege');
        return;
      }
      throw err;
    }

    const loaded = loadMemoFile(danglingMemo);
    assert.equal(loaded.status, 'read-error');
    assert.match(loaded.error, /symlink/i);
    rmSync(danglingMemo, { force: true });

    const lockDir = mkdtempSync(join(tmpdir(), 'ptmod-memo-locksym-'));
    try {
      symlinkSync(join(lockDir, 'missing.lock'), join(lockDir, '.memo.lock'));
      const store = createMemoStore({ filePath: join(lockDir, 'memo.json'), lockTimeoutMs: 150 });
      const res = store.applyAction({ type: 'addTask', text: 'must fail ESYMLINK not timeout' });
      assert.equal(res.ok, false);
      assert.equal(res.code, 'write-failed');
      assert.match(res.error, /symlink/i);
      assert.equal(existsSync(join(lockDir, 'missing.lock')), false, 'dangling symlink target must never be created');
    } finally {
      rmSync(lockDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
