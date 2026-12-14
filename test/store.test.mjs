import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createMemoStore,
  loadMemoFile,
  loadMemoState,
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
