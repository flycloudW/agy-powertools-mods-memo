import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  compareSemver,
  createUpdater,
  extractSafeTarGz,
  fetchLatestReleaseInfo,
  isAllowedReleasePageUrl,
  isAllowedUpdateUrl,
  parseSemver,
  parseSha256Sums,
  safeFetchBuffer,
  syncExtractedFilesToPluginRoot,
  validateExtractedRelease,
  verifySha256
} from '../lib/updater.mjs';
import { runCliAsync } from '../lib/cli.mjs';

function makeTarHeader(name, size, typeFlag = '0', mode = 0o644) {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, Math.min(100, Buffer.byteLength(name)), 'utf8');
  header.write(mode.toString(8).padStart(7, '0') + '\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
  header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136, 12, 'ascii');
  header.fill(32, 148, 156);
  header[156] = typeFlag.charCodeAt(0);
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return header;
}

function buildTarGz(entries) {
  const blocks = [];
  for (const e of entries) {
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data || '', 'utf8');
    blocks.push(makeTarHeader(e.name, e.typeFlag === '5' ? 0 : data.length, e.typeFlag || '0', e.mode ?? 0o644));
    if (e.typeFlag !== '5' && data.length > 0) {
      blocks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad) blocks.push(Buffer.alloc(pad, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(blocks));
}

function makeValidReleaseTarGz(version, extraEntries = []) {
  const root = 'agy-powertools-mods-memo';
  const manifest = JSON.stringify({ name: root, version }, null, 2);
  return buildTarGz([
    { name: `${root}/`, typeFlag: '5' },
    { name: `${root}/plugin.json`, data: manifest },
    { name: `${root}/LICENSE`, data: 'MIT' },
    { name: `${root}/README.md`, data: `# v${version}` },
    { name: `${root}/lib/store.mjs`, data: `// store ${version}\n` },
    { name: `${root}/lib/updater.mjs`, data: `// updater ${version}\n` },
    { name: `${root}/lib/cli.mjs`, data: `// cli lib ${version}\n` },
    { name: `${root}/lib/cdp-bridge.mjs`, data: `// bridge ${version}\n` },
    { name: `${root}/lib/overview-ui.js`, data: `// ui ${version}\n` },
    { name: `${root}/bin/memo.mjs`, data: `#!/usr/bin/env node\n// cli ${version}\n`, mode: 0o755 },
    { name: `${root}/sidecars/memo/main.mjs`, data: `// main ${version}\n` },
    { name: `${root}/sidecars/memo/sidecar.json`, data: JSON.stringify({ env: { AGY_MEMO_VERSION: version } }) },
    { name: `${root}/skills/overview-memo/SKILL.md`, data: `---\nname: overview-memo\n---\n` },
    ...extraEntries
  ]);
}

test('semver, URL allowlists, and SHA256SUMS helpers enforce strict boundaries', () => {
  assert.deepEqual(parseSemver('v1.2.3'), { major: 1, minor: 2, patch: 3, normalized: '1.2.3' });
  assert.equal(parseSemver('1.2.3-beta'), null);
  assert.equal(parseSemver('../1.0.0'), null);
  assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
  assert.equal(compareSemver('1.1.0', 'v1.1.0'), 0);
  assert.equal(compareSemver('1.0.2', '1.1.0'), -1);

  assert.equal(isAllowedUpdateUrl('https://github.com/flycloudW/agy-powertools-mods-memo/releases/latest'), true);
  assert.equal(isAllowedUpdateUrl('https://release-assets.githubusercontent.com/a/b'), true);
  assert.equal(isAllowedUpdateUrl('http://github.com/flycloudW/agy-powertools-mods-memo'), false);
  assert.equal(isAllowedUpdateUrl('https://evil.example/payload.tar.gz'), false);
  assert.equal(isAllowedUpdateUrl('https://github.com:8443/flycloudW/agy-powertools-mods-memo'), false);
  assert.equal(isAllowedUpdateUrl('https://user:pass@github.com/x'), false);

  assert.equal(isAllowedReleasePageUrl('https://github.com/flycloudW/agy-powertools-mods-memo/releases/tag/v1.2.0'), true);
  assert.equal(isAllowedReleasePageUrl('https://github.com:8443/flycloudW/agy-powertools-mods-memo/releases/tag/v1.2.0'), false);
  assert.equal(isAllowedReleasePageUrl('https://user:pass@github.com/flycloudW/agy-powertools-mods-memo/releases/tag/v1.2.0'), false);
  assert.equal(isAllowedReleasePageUrl('https://github.com/other/repo/releases/tag/v1.2.0'), false);
  assert.equal(isAllowedReleasePageUrl('https://github.com/flycloudW/agy-powertools-mods-memo/releases/tag/v1.2.0?x=1'), false);

  const sample = Buffer.from('hello-release');
  const hex = createHash('sha256').update(sample).digest('hex');
  const sums = parseSha256Sums(`${hex}  agy-powertools-mods-memo-v1.2.0.tar.gz\n`);
  assert.equal(verifySha256(sample, sums.get('agy-powertools-mods-memo-v1.2.0.tar.gz')), true);
  assert.equal(verifySha256(Buffer.from('tampered'), sums.get('agy-powertools-mods-memo-v1.2.0.tar.gz')), false);
});

test('extractSafeTarGz rejects symlinks, hardlinks, path traversal, foreign roots, and bad manifests', () => {
  assert.throws(() => extractSafeTarGz(buildTarGz([
    { name: 'agy-powertools-mods-memo/lib/evil.mjs', typeFlag: '2', data: '' }
  ])), /Disallowed tar entry type/);

  assert.throws(() => extractSafeTarGz(buildTarGz([
    { name: 'agy-powertools-mods-memo/lib/link.mjs', typeFlag: '1', data: '' }
  ])), /Disallowed tar entry type/);

  assert.throws(() => extractSafeTarGz(buildTarGz([
    { name: 'agy-powertools-mods-memo/../escape.txt', data: 'bad' }
  ])), /Path traversal/);

  assert.throws(() => extractSafeTarGz(buildTarGz([
    { name: 'other-plugin/plugin.json', data: '{}' }
  ])), /outside expected root/);

  const valid = extractSafeTarGz(makeValidReleaseTarGz('1.2.0'));
  assert.equal(validateExtractedRelease(valid, '1.2.0').version, '1.2.0');
  assert.throws(() => validateExtractedRelease(valid, '1.3.0'), /version mismatch/i);
});

test('createUpdater checks via rate-limit-free redirect, rejects hash tamper & .git dirs, and hot-updates safely', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'ptmod-updater-e2e-'));
  const pluginRoot = join(workDir, 'plugin');
  const dataDir = join(workDir, 'plugin_data');
  const statePath = join(dataDir, 'update-state.json');
  const memoPath = join(dataDir, 'memo.json');

  mkdirSync(join(pluginRoot, 'lib'), { recursive: true });
  mkdirSync(join(pluginRoot, 'sidecars', 'memo'), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(pluginRoot, 'plugin.json'), JSON.stringify({ name: 'agy-powertools-mods-memo', version: '1.1.0' }), 'utf8');
  writeFileSync(join(pluginRoot, 'lib', 'obsolete.mjs'), '// should be removed on update\n', 'utf8');
  writeFileSync(memoPath, JSON.stringify({ version: 2, groups: [{ id: 'g1', title: 'KeepMe', items: [] }] }), 'utf8');

  const releaseTar = makeValidReleaseTarGz('1.2.0');
  const goodSha = createHash('sha256').update(releaseTar).digest('hex');
  let serveTampered = false;
  let apiRateLimited = true;

  const server = createServer((req, res) => {
    if (req.url === '/flycloudW/agy-powertools-mods-memo/releases/latest') {
      res.writeHead(302, { Location: '/flycloudW/agy-powertools-mods-memo/releases/tag/v1.2.0' });
      res.end();
      return;
    }
    if (req.url === '/repos/flycloudW/agy-powertools-mods-memo/releases/tags/v1.2.0') {
      if (apiRateLimited) { res.writeHead(403); res.end('rate limited'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ body: '## Highlights\n- Safe hot-update' }));
      return;
    }
    if (req.url === '/flycloudW/agy-powertools-mods-memo/releases/download/v1.2.0/SHA256SUMS.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`${goodSha}  agy-powertools-mods-memo-v1.2.0.tar.gz\n`);
      return;
    }
    if (req.url === '/flycloudW/agy-powertools-mods-memo/releases/download/v1.2.0/agy-powertools-mods-memo-v1.2.0.tar.gz') {
      res.writeHead(200, { 'Content-Type': 'application/gzip' });
      res.end(serveTampered ? Buffer.from('corrupted-archive-bytes') : releaseTar);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let appliedEvent = null;

  try {
    const updater = createUpdater({
      pluginRoot,
      statePath,
      githubBaseUrl: baseUrl,
      apiBaseUrl: baseUrl,
      allowHttpLoopback: true,
      onApplied: info => { appliedEvent = info; }
    });

    const chk = await updater.checkForUpdates({ manual: true });
    assert.equal(chk.ok, true);
    assert.equal(chk.status.busy, false, 'busy must be false once check completes');
    assert.equal(chk.status.updateAvailable, true);
    assert.equal(chk.status.latestVersion, '1.2.0');
    assert.equal(chk.status.phase, 'available');

    // Tampered archive must fail closed and leave v1.1.0 intact
    serveTampered = true;
    const tampered = await updater.applyUpdate();
    assert.equal(tampered.ok, false);
    assert.equal(tampered.status.busy, false, 'busy must reset to false after failed apply');
    assert.match(tampered.error, /SHA-256/);
    assert.equal(JSON.parse(readFileSync(join(pluginRoot, 'plugin.json'), 'utf8')).version, '1.1.0');

    // Dismissing error banner with empty version must NOT hide available 1.2.0 update
    const clearedErr = await updater.handleAction({ type: 'update.dismiss', version: '' });
    assert.equal(clearedErr.status.dismissed, false);
    assert.equal(clearedErr.status.phase, 'available');

    // Toggle autoCheck via CLI & check status
    const autoOff = await runCliAsync(['update', 'auto', 'off', '--json'], {
      pluginRoot,
      statePath,
      updaterOptions: { githubBaseUrl: baseUrl, apiBaseUrl: baseUrl, allowHttpLoopback: true }
    });
    assert.equal(autoOff.exitCode, 0);
    assert.equal(JSON.parse(autoOff.stdout).status.autoCheck, false);

    // Refuse updating a .git working tree
    mkdirSync(join(pluginRoot, '.git'));
    serveTampered = false;
    const gitBlocked = await updater.applyUpdate();
    assert.equal(gitBlocked.ok, false);
    assert.match(gitBlocked.error, /Git/i);
    rmSync(join(pluginRoot, '.git'), { recursive: true, force: true });

    // Verified hot-update succeeds end-to-end
    apiRateLimited = false;
    const okApply = await updater.applyUpdate();
    assert.equal(okApply.ok, true, okApply.error);
    assert.equal(okApply.updated, true);
    assert.equal(okApply.fromVersion, '1.1.0');
    assert.equal(okApply.toVersion, '1.2.0');
    assert.deepEqual(appliedEvent, { fromVersion: '1.1.0', toVersion: '1.2.0' });
    assert.equal(JSON.parse(readFileSync(join(pluginRoot, 'plugin.json'), 'utf8')).version, '1.2.0');
    assert.equal(existsSync(join(pluginRoot, 'lib', 'obsolete.mjs')), false, 'obsolete file should be removed');
    assert.equal(JSON.parse(readFileSync(memoPath, 'utf8')).groups[0].title, 'KeepMe', 'memo.json must stay untouched');
    assert.equal(readdirSync(dataDir).some(f => f.startsWith('.ptmod-memo-backup-')), false, 'backup dir must be cleaned up');
  } finally {
    server.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

function makePaxRecord(key, value) {
  const body = Buffer.from(` ${key}=${value}\n`, 'utf8');
  let len = body.length + 1;
  while (Buffer.byteLength(String(len), 'ascii') + body.length !== len) {
    len = Buffer.byteLength(String(len), 'ascii') + body.length;
  }
  return Buffer.concat([Buffer.from(String(len), 'ascii'), body]);
}

test('PAX UTF-8 byte-offset parsing, malformed PAX rejection, and case-collision rejection', () => {
  const utf8Path = 'agy-powertools-mods-memo/skills/overview-memo/说明.md';
  const paxData = Buffer.concat([makePaxRecord('path', utf8Path), makePaxRecord('size', '5')]);
  const goodPaxTar = buildTarGz([
    { name: 'PaxHeader/file', typeFlag: 'x', data: paxData },
    { name: 'agy-powertools-mods-memo/skills/placeholder', typeFlag: '0', data: 'hello' }
  ]);
  const extracted = extractSafeTarGz(goodPaxTar);
  assert.equal(extracted.get('skills/overview-memo/说明.md')?.data.toString('utf8'), 'hello');

  const badPaxTar = buildTarGz([
    { name: 'PaxHeader/bad', typeFlag: 'x', data: Buffer.from('999 path=short\n', 'utf8') },
    { name: 'agy-powertools-mods-memo/lib/a.mjs', typeFlag: '0', data: 'x' }
  ]);
  assert.throws(() => extractSafeTarGz(badPaxTar), /Malformed PAX/i);

  const badSizePaxTar = buildTarGz([
    { name: 'PaxHeader/badsize', typeFlag: 'x', data: makePaxRecord('size', '-5') },
    { name: 'agy-powertools-mods-memo/lib/a.mjs', typeFlag: '0', data: 'x' }
  ]);
  assert.throws(() => extractSafeTarGz(badSizePaxTar), /Invalid PAX size/i);

  const caseDupTar = buildTarGz([
    { name: 'agy-powertools-mods-memo/lib/store.mjs', data: 'a' },
    { name: 'agy-powertools-mods-memo/lib/Store.mjs', data: 'b' }
  ]);
  assert.throws(() => extractSafeTarGz(caseDupTar), /Duplicate archive entry/i);
});

test('syncExtractedFilesToPluginRoot preserves case-only renames, rolls back on write error, and rejects symlink dirs', t => {
  const workDir = mkdtempSync(join(tmpdir(), 'ptmod-sync-test-'));
  const pluginRoot = join(workDir, 'plugin');
  const backupBase = join(workDir, 'backups');
  mkdirSync(join(pluginRoot, 'lib'), { recursive: true });
  mkdirSync(backupBase, { recursive: true });
  writeFileSync(join(pluginRoot, 'README.md'), 'old readme', 'utf8');
  writeFileSync(join(pluginRoot, 'plugin.json'), '{"name":"agy-powertools-mods-memo","version":"1.1.0"}', 'utf8');

  try {
    // Case-only rename (README.md -> readme.md) must NOT delete newly written file
    const renameFiles = new Map([
      ['readme.md', { data: Buffer.from('new readme', 'utf8'), mode: 0o644 }],
      ['plugin.json', { data: Buffer.from('{"name":"agy-powertools-mods-memo","version":"1.2.0"}', 'utf8'), mode: 0o644 }]
    ]);
    syncExtractedFilesToPluginRoot(pluginRoot, renameFiles, { backupParentDir: backupBase });
    assert.equal(readFileSync(join(pluginRoot, 'readme.md'), 'utf8'), 'new readme');

    // Mid-sync failure (target path is a directory instead of a file) must roll back cleanly
    mkdirSync(join(pluginRoot, 'lib', 'conflict.mjs'), { recursive: true });
    const failingFiles = new Map([
      ['lib/aaa-first.mjs', { data: Buffer.from('should rollback', 'utf8'), mode: 0o644 }],
      ['lib/conflict.mjs', { data: Buffer.from('boom', 'utf8'), mode: 0o644 }],
      ['plugin.json', { data: Buffer.from('{"name":"agy-powertools-mods-memo","version":"1.3.0"}', 'utf8'), mode: 0o644 }]
    ]);
    assert.throws(() => syncExtractedFilesToPluginRoot(pluginRoot, failingFiles, { backupParentDir: backupBase }), /Cannot overwrite non-file/);
    assert.equal(existsSync(join(pluginRoot, 'lib', 'aaa-first.mjs')), false, 'new file must be rolled back');
    assert.equal(JSON.parse(readFileSync(join(pluginRoot, 'plugin.json'), 'utf8')).version, '1.2.0', 'plugin.json must stay at 1.2.0');

    // Symlink/junction backupBase must be rejected
    const linkedBackup = join(workDir, 'linked-backup');
    try {
      symlinkSync(backupBase, linkedBackup, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (err) {
      if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EACCES')) return;
      throw err;
    }
    assert.throws(() => syncExtractedFilesToPluginRoot(pluginRoot, renameFiles, { backupParentDir: linkedBackup }), /symlink/i);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('updater blocks off-origin redirects, streaming oversize responses, downgrades, live CLI auto-off, and busy locks', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'ptmod-updater-sec-'));
  const pluginRoot = join(workDir, 'plugin');
  const dataDir = join(workDir, 'data');
  const statePath = join(dataDir, 'update-state.json');
  mkdirSync(pluginRoot, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(pluginRoot, 'plugin.json'), JSON.stringify({ name: 'agy-powertools-mods-memo', version: '1.1.0' }), 'utf8');

  let mode = 'off-origin';
  let requestCount = 0;
  const server = createServer((req, res) => {
    requestCount += 1;
    if (req.url === '/flycloudW/agy-powertools-mods-memo/releases/latest') {
      if (mode === 'off-origin') {
        res.writeHead(302, { Location: 'https://evil.example/flycloudW/agy-powertools-mods-memo/releases/tag/v9.9.9' });
        res.end();
        return;
      }
      if (mode === 'downgrade') {
        res.writeHead(302, { Location: '/flycloudW/agy-powertools-mods-memo/releases/tag/v1.0.2' });
        res.end();
        return;
      }
      res.writeHead(302, { Location: '/flycloudW/agy-powertools-mods-memo/releases/tag/v1.2.0' });
      res.end();
      return;
    }
    if (req.url === '/oversize') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(Buffer.alloc(128 * 1024, 0x61));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Off-origin redirect must throw
    await assert.rejects(
      fetchLatestReleaseInfo({ githubBaseUrl: baseUrl, apiBaseUrl: '', allowHttpLoopback: true }),
      /Disallowed release redirect target/i
    );

    // 2. Streaming oversize payload must abort at limit
    await assert.rejects(
      safeFetchBuffer(`${baseUrl}/oversize`, { maxBytes: 1024, allowHttpLoopback: true }),
      /exceeds size limit/i
    );

    // 3. Anti-downgrade (remote 1.0.2 < installed 1.1.0)
    mode = 'downgrade';
    const updater = createUpdater({
      pluginRoot,
      statePath,
      githubBaseUrl: baseUrl,
      apiBaseUrl: '',
      allowHttpLoopback: true,
      startupDelayMs: 60,
      checkIntervalMs: 100
    });
    const downRes = await updater.checkForUpdates({ manual: true });
    assert.equal(downRes.ok, true);
    assert.equal(downRes.status.updateAvailable, false);
    assert.equal(downRes.status.phase, 'up-to-date');
    // Subsequent unrelated action must not re-show stale up-to-date phase
    const statusAfter = updater.getStatus();
    assert.equal(statusAfter.phase, 'idle');

    // 4. Running updater must honor CLI `update auto off` on disk and NOT overwrite it back to true
    const cliOff = await runCliAsync(['update', 'auto', 'off', '--json'], { pluginRoot, statePath });
    assert.equal(cliOff.exitCode, 0);
    const countBeforeStart = requestCount;
    updater.start();
    await new Promise(r => setTimeout(r, 140));
    updater.stop();
    assert.equal(requestCount, countBeforeStart, 'running updater must reload autoCheck=false from disk and skip network');
    assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).autoCheck, false);

    // 5. Cross-process .update.lock contention returns update-busy
    const lockPath = join(dataDir, '.update.lock');
    writeFileSync(lockPath, JSON.stringify({ pid: 999999, token: 'other', ts: Date.now() }), 'utf8');
    mode = 'upgrade';
    const lockedUpdater = createUpdater({
      pluginRoot,
      statePath,
      githubBaseUrl: baseUrl,
      apiBaseUrl: '',
      allowHttpLoopback: true,
      lockTimeoutMs: 120
    });
    const busyApply = await lockedUpdater.applyUpdate();
    assert.equal(busyApply.ok, false);
    assert.equal(busyApply.code, 'update-busy');
    rmSync(lockPath, { force: true });
  } finally {
    server.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('stale .update.lock reclaims cleanly, respects live reclaim holder, times out on unremovable lock, and prefs write failure never mutates status', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'ptmod-updater-r2-'));
  const pluginRoot = join(workDir, 'plugin');
  const dataDir = join(workDir, 'data');
  const statePath = join(dataDir, 'update-state.json');
  const lockPath = join(dataDir, '.update.lock');
  const reclaimPath = join(dataDir, '.update.lock.reclaim');
  mkdirSync(pluginRoot, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(pluginRoot, 'plugin.json'), JSON.stringify({ name: 'agy-powertools-mods-memo', version: '1.1.0' }), 'utf8');

  const server = createServer((req, res) => {
    if (req.url === '/flycloudW/agy-powertools-mods-memo/releases/latest') {
      res.writeHead(302, { Location: '/flycloudW/agy-powertools-mods-memo/releases/tag/v1.1.0' });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const updater = createUpdater({
      pluginRoot,
      statePath,
      githubBaseUrl: baseUrl,
      apiBaseUrl: '',
      allowHttpLoopback: true,
      lockTimeoutMs: 120
    });

    // 1. Live .update.lock.reclaim owned by another process must NOT be unlinked on EEXIST
    writeFileSync(lockPath, '{"pid":999999}', 'utf8');
    const oldTime = new Date(Date.now() - 300_000);
    utimesSync(lockPath, oldTime, oldTime);
    writeFileSync(reclaimPath, 'holder-A', 'utf8');
    const contended = await updater.applyUpdate();
    assert.equal(contended.ok, false);
    assert.equal(contended.code, 'update-busy');
    assert.equal(existsSync(reclaimPath), true, 'live .update.lock.reclaim must not be deleted by contender');
    rmSync(reclaimPath, { force: true });

    // 2. Stale file lock is reclaimed and applyUpdate completes cleanly (up to date)
    const reclaimed = await updater.applyUpdate();
    assert.equal(reclaimed.ok, true);
    assert.equal(reclaimed.updated, false);
    assert.equal(existsSync(lockPath), false);

    // 3. Unremovable stale directory at .update.lock must time out cleanly instead of hanging
    mkdirSync(lockPath);
    utimesSync(lockPath, oldTime, oldTime);
    const dirLockRes = await updater.applyUpdate();
    assert.equal(dirLockRes.ok, false);
    assert.equal(dirLockRes.code, 'update-busy');
    rmSync(lockPath, { recursive: true, force: true });

    // 4. Write failure on update.setAutoCheck / update.dismiss must keep in-memory status unchanged & fail CLI with exit 1
    rmSync(statePath, { force: true });
    mkdirSync(statePath);
    const setFail = await updater.handleAction({ type: 'update.setAutoCheck', enabled: false });
    assert.equal(setFail.ok, false);
    assert.equal(setFail.code, 'write-failed');
    assert.equal(setFail.status.autoCheck, true, 'autoCheck must stay true when write fails');

    const cliFail = await runCliAsync(['update', 'auto', 'off', '--json'], { pluginRoot, statePath });
    assert.equal(cliFail.exitCode, 1);
    assert.equal(JSON.parse(cliFail.stderr).code, 'write-failed');

    const disFail = await updater.handleAction({ type: 'update.dismiss', version: '1.2.0' });
    assert.equal(disFail.ok, false);
    assert.equal(disFail.code, 'write-failed');
    assert.equal(disFail.status.dismissed, false);
  } finally {
    server.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('concurrent checkForUpdates never clobbers downloading or reloading phases during applyUpdate', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'ptmod-updater-race-'));
  const pluginRoot = join(workDir, 'plugin');
  const dataDir = join(workDir, 'data');
  const statePath = join(dataDir, 'update-state.json');
  mkdirSync(join(pluginRoot, 'lib'), { recursive: true });
  mkdirSync(join(pluginRoot, 'sidecars', 'memo'), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(pluginRoot, 'plugin.json'), JSON.stringify({ name: 'agy-powertools-mods-memo', version: '1.1.0' }), 'utf8');
  writeFileSync(statePath, JSON.stringify({ version: 1, autoCheck: true, dismissedVersion: '', lastCheckedAt: 1, latestVersion: '1.2.0', releaseUrl: '', releaseNotes: '', lastError: '' }), 'utf8');

  const releaseTar = makeValidReleaseTarGz('1.2.0');
  const goodSha = createHash('sha256').update(releaseTar).digest('hex');
  let releaseCheckReq = null;
  let releaseDownloadReq = null;
  let notifyCheckArrived = null;
  let notifyDownloadArrived = null;
  const checkArrived = new Promise(r => { notifyCheckArrived = r; });
  const downloadArrived = new Promise(r => { notifyDownloadArrived = r; });

  const server = createServer((req, res) => {
    if (req.url === '/flycloudW/agy-powertools-mods-memo/releases/latest') {
      releaseCheckReq = () => {
        res.writeHead(302, { Location: '/flycloudW/agy-powertools-mods-memo/releases/tag/v1.2.0' });
        res.end();
      };
      notifyCheckArrived?.();
      return;
    }
    if (req.url === '/flycloudW/agy-powertools-mods-memo/releases/download/v1.2.0/SHA256SUMS.txt') {
      res.writeHead(200);
      res.end(`${goodSha}  agy-powertools-mods-memo-v1.2.0.tar.gz\n`);
      return;
    }
    if (req.url === '/flycloudW/agy-powertools-mods-memo/releases/download/v1.2.0/agy-powertools-mods-memo-v1.2.0.tar.gz') {
      releaseDownloadReq = () => {
        res.writeHead(200);
        res.end(releaseTar);
      };
      notifyDownloadArrived?.();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const updater = createUpdater({
      pluginRoot,
      statePath,
      githubBaseUrl: baseUrl,
      apiBaseUrl: '',
      allowHttpLoopback: true
    });

    const bgCheck = updater.checkForUpdates({ manual: false });
    await checkArrived;
    const applyP = updater.applyUpdate();
    await downloadArrived;
    assert.equal(updater.getStatus().phase, 'downloading');

    // Resolve background check while applyUpdate is actively downloading
    releaseCheckReq?.();
    const bgRes = await bgCheck;
    assert.equal(bgRes.ok, false);
    assert.equal(bgRes.code, 'update-busy');
    assert.equal(updater.getStatus().phase, 'downloading', 'background check must not clobber downloading phase');

    // Finish download and verify reloading phase stays sticky
    releaseDownloadReq?.();
    const appRes = await applyP;
    assert.equal(appRes.ok, true);
    assert.equal(updater.getStatus().phase, 'reloading');
    const lateCheck = await updater.checkForUpdates({ manual: true });
    assert.equal(lateCheck.ok, false);
    assert.equal(lateCheck.code, 'update-reloading');
    assert.equal(updater.getStatus().phase, 'reloading');
  } finally {
    server.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});
