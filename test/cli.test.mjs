import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../lib/cli.mjs';
import { loadMemoState } from '../lib/store.mjs';

const BIN_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'memo.mjs');

function makeTempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cli-test-'));
  return { dir, filePath: join(dir, 'memo.json') };
}

function runJson(args, options = {}) {
  const res = runCli([...args, '--json'], options);
  const raw = res.exitCode === 0 ? res.stdout : res.stderr;
  return { ...res, data: JSON.parse(raw) };
}

test('CLI supports full idempotent task, group, and note lifecycle', () => {
  const { dir, filePath } = makeTempFile();
  try {
    const a1 = runJson(['add', '接入热同步', '--group', 'MemoMod', '--create-group', '--dedupe', '--file', filePath]);
    assert.equal(a1.exitCode, 0);
    assert.equal(a1.data.created, true);
    assert.equal(a1.data.groupCreated, true);
    const taskId = a1.data.item.id;

    const a2 = runJson(['add', '接入热同步', '--group', 'MemoMod', '--create-group', '--dedupe', '--file', filePath]);
    assert.equal(a2.exitCode, 0);
    assert.equal(a2.data.created, false);
    assert.equal(a2.data.deduplicated, true);
    assert.equal(a2.data.item.id, taskId);

    const d1 = runJson(['done', '接入热同步', '--group', 'MemoMod', '--file', filePath]);
    assert.equal(d1.exitCode, 0);
    assert.equal(d1.data.changed, true);
    assert.equal(d1.data.item.done, true);

    const d2 = runJson(['done', taskId, '--file', filePath]);
    assert.equal(d2.exitCode, 0);
    assert.equal(d2.data.changed, false);

    const u1 = runJson(['undone', taskId, '--file', filePath]);
    assert.equal(u1.exitCode, 0);
    assert.equal(u1.data.changed, true);
    assert.equal(u1.data.item.done, false);

    const e1 = runJson(['edit', taskId, '接入热同步与 CLI', '--file', filePath]);
    assert.equal(e1.exitCode, 0);

    const n1 = runJson(['note-append', '记录 A', '--dedupe', '--file', filePath]);
    assert.equal(n1.exitCode, 0);
    assert.equal(n1.data.changed, true);

    const n2 = runJson(['note', 'append', '记录 A', '--dedupe', '--file', filePath]);
    assert.equal(n2.exitCode, 0);
    assert.equal(n2.data.changed, false);
    assert.equal(n2.data.deduplicated, true);

    const n3 = runJson(['note', 'append', '记录 B', '--sep', '\\n\\n', '--file', filePath]);
    assert.equal(n3.exitCode, 0);
    assert.equal(loadMemoState(filePath).note, '记录 A\n\n记录 B');

    const listed = runJson(['list', '--pending', '--group', 'MemoMod', '--with-note', '--file', filePath]);
    assert.equal(listed.exitCode, 0);
    assert.equal(listed.data.summary.pending, 1);
    assert.equal(listed.data.groups[0].items[0].text, '接入热同步与 CLI');
    assert.equal(listed.data.note, '记录 A\n\n记录 B');

    assert.equal(runJson(['done', taskId, '--file', filePath]).exitCode, 0);
    const cleared = runJson(['clear-done', '--group', 'MemoMod', '--file', filePath]);
    assert.equal(cleared.exitCode, 0);
    assert.equal(cleared.data.removed, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI enforces ambiguity checks, exit code 2 on bad args, and refuses writes on corrupt store', () => {
  const { dir, filePath } = makeTempFile();
  try {
    assert.equal(runJson(['add', '同名任务', '--group', 'G1', '--create-group', '--file', filePath]).exitCode, 0);
    assert.equal(runJson(['add', '同名任务', '--group', 'G2', '--create-group', '--file', filePath]).exitCode, 0);

    const amb = runJson(['done', '同名任务', '--file', filePath]);
    assert.equal(amb.exitCode, 1);
    assert.equal(amb.data.code, 'ambiguous-item');
    assert.equal(amb.data.candidates.length, 2);

    const badFlag = runJson(['list', '--unknown-flag', '--file', filePath]);
    assert.equal(badFlag.exitCode, 2);
    assert.equal(badFlag.data.code, 'invalid-args');

    const badNote = runJson(['note', 'set', '--file', filePath]);
    assert.equal(badNote.exitCode, 2);

    const rawCorrupt = '{corrupt-data-must-survive';
    writeFileSync(filePath, rawCorrupt, 'utf8');
    const readCorrupt = runJson(['list', '--file', filePath]);
    assert.equal(readCorrupt.exitCode, 0);
    assert.equal(readCorrupt.data.recoveryMode, true);

    for (const cmdArgs of [
      ['add', '不应写入', '--file', filePath],
      ['done', 't_1', '--file', filePath],
      ['note-append', '不应写入', '--file', filePath],
      ['group', 'add', '不应写入', '--file', filePath]
    ]) {
      const blocked = runJson(cmdArgs);
      assert.equal(blocked.exitCode, 1);
      assert.equal(blocked.data.code, 'store-corrupt');
    }
    assert.equal(readFileSync(filePath, 'utf8'), rawCorrupt);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bin/memo.mjs handles --stdin and serializes concurrent multi-process writes without lost updates', async () => {
  const { dir, filePath } = makeTempFile();
  try {
    const stdinRes = spawnSync(
      process.execPath,
      [BIN_PATH, 'add', '--group', 'MultiProc', '--create-group', '--stdin', '--json', '--file', filePath],
      { input: '包含 "引号" 与\n换行的任务', encoding: 'utf8' }
    );
    assert.equal(stdinRes.status, 0, stdinRes.stderr);
    const stdinData = JSON.parse(stdinRes.stdout);
    assert.equal(stdinData.ok, true);
    assert.equal(stdinData.item.text, '包含 "引号" 与\n换行的任务');

    const workerCount = 6;
    const runs = Array.from({ length: workerCount }, (_, idx) => new Promise((resolveRun, rejectRun) => {
      const child = spawn(
        process.execPath,
        [BIN_PATH, 'add', `并发任务-${idx}`, '--group', 'MultiProc', '--json', '--file', filePath],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let out = '';
      let err = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.stderr.on('data', chunk => { err += chunk; });
      child.on('error', rejectRun);
      child.on('close', code => resolveRun({ code, out, err }));
    }));

    const results = await Promise.all(runs);
    for (const r of results) {
      assert.equal(r.code, 0, `worker failed: ${r.err}`);
      assert.equal(JSON.parse(r.out).ok, true);
    }

    const finalState = loadMemoState(filePath);
    const group = finalState.groups.find(g => g.title === 'MultiProc');
    assert.ok(group);
    assert.equal(group.items.length, workerCount + 1);
    for (let i = 0; i < workerCount; i++) {
      assert.ok(group.items.some(t => t.text === `并发任务-${i}`), `missing task ${i}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI rejects empty --file/--group, surfaces recoveryMode on reads, guards --stdin errors, and handles --if-exists', () => {
  const { dir, filePath } = makeTempFile();
  try {
    assert.equal(runJson(['add', '保留事项', '--group', 'G1', '--create-group', '--file', filePath]).exitCode, 0);
    assert.equal(runJson(['done', '保留事项', '--group', 'G1', '--file', filePath]).exitCode, 0);

    const emptyFile = runJson(['list', '--file', '']);
    assert.equal(emptyFile.exitCode, 2);
    assert.equal(emptyFile.data.code, 'invalid-args');

    const emptyGroup = runJson(['clear-done', '--group', '   ', '--file', filePath]);
    assert.equal(emptyGroup.exitCode, 2);
    assert.equal(emptyGroup.data.code, 'invalid-args');
    assert.equal(loadMemoState(filePath).groups.find(g => g.title === 'G1').items.length, 1, 'empty --group must not wipe completed items');

    const skipDel = runJson(['delete', 't_missing', '--if-exists', '--file', filePath]);
    assert.equal(skipDel.exitCode, 0);
    assert.equal(skipDel.data.deleted, false);

    const skipGrpDel = runJson(['group', 'delete', 'NoSuchGroup', '--if-exists', '--file', filePath]);
    assert.equal(skipGrpDel.exitCode, 0);
    assert.equal(skipGrpDel.data.deleted, false);

    const stdinErr = runJson(['add', '--stdin', '--file', filePath], {
      readStdinFn: () => { throw new Error('EBADF simulated'); }
    });
    assert.equal(stdinErr.exitCode, 1);
    assert.equal(stdinErr.data.code, 'stdin-error');

    writeFileSync(filePath, '{corrupt', 'utf8');
    const grpCorrupt = runJson(['group', 'list', '--file', filePath]);
    assert.equal(grpCorrupt.exitCode, 0);
    assert.equal(grpCorrupt.data.recoveryMode, true);

    const noteHuman = runCli(['note', 'get', '--file', filePath]);
    assert.equal(noteHuman.exitCode, 0);
    assert.match(noteHuman.stdout, /\[WARNING\] Recovery mode active/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bin/memo.mjs flushes large piped JSON outputs intact and rejects oversized --stdin streams', () => {
  const { dir, filePath } = makeTempFile();
  try {
    const bigNote = 'A'.repeat(95_000);
    const setRes = spawnSync(
      process.execPath,
      [BIN_PATH, 'note', 'set', '--stdin', '--json', '--file', filePath],
      { input: bigNote, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }
    );
    assert.equal(setRes.status, 0, setRes.stderr);
    assert.equal(JSON.parse(setRes.stdout).length, 95_000);

    const listRes = spawnSync(
      process.execPath,
      [BIN_PATH, 'list', '--with-note', '--json', '--file', filePath],
      { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }
    );
    assert.equal(listRes.status, 0, listRes.stderr);
    const parsed = JSON.parse(listRes.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.note.length, 95_000);

    const hugeInput = Buffer.alloc(2 * 1024 * 1024 + 4096, 0x78);
    const hugeRes = spawnSync(
      process.execPath,
      [BIN_PATH, 'note', 'set', '--stdin', '--json', '--file', filePath],
      { input: hugeInput, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }
    );
    assert.equal(hugeRes.status, 1);
    assert.equal(JSON.parse(hugeRes.stderr).code, 'limit-reached');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
