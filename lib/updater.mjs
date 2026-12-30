import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  cpSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { atomicWriteJson, PLUGIN_ID, resolveMemoDataDir } from './store.mjs';

export const REPO_OWNER = 'flycloudW';
export const REPO_NAME = 'agy-powertools-mods-memo';
export const REPO_SLUG = `${REPO_OWNER}/${REPO_NAME}`;
export const DEFAULT_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_STARTUP_DELAY_MS = 12_000;
export const MAX_SUMS_BYTES = 64 * 1024;
export const MAX_NOTES_JSON_BYTES = 256 * 1024;
export const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024;
export const MAX_EXTRACTED_BYTES = 15 * 1024 * 1024;
export const MAX_EXTRACTED_FILES = 200;
export const MAX_REDIRECTS = 5;

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const ALLOWED_UPDATE_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
]);
const ALLOWED_RUNTIME_TOP = new Set([
  'plugin.json',
  'LICENSE',
  'README.md',
  'assets',
  'bin',
  'lib',
  'sidecars',
  'skills'
]);
const REQUIRED_RUNTIME_FILES = [
  'plugin.json',
  'lib/store.mjs',
  'lib/updater.mjs',
  'lib/cli.mjs',
  'lib/cdp-bridge.mjs',
  'lib/overview-ui.js',
  'bin/memo.mjs',
  'sidecars/memo/main.mjs',
  'sidecars/memo/sidecar.json',
  'skills/overview-memo/SKILL.md'
];
const RM_RETRY_OPTS = { force: true, maxRetries: 4, retryDelay: 25 };

export function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const m = SEMVER_RE.exec(raw.trim());
  if (!m) return null;
  const major = Number.parseInt(m[1], 10);
  const minor = Number.parseInt(m[2], 10);
  const patch = Number.parseInt(m[3], 10);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return null;
  return { major, minor, patch, normalized: `${major}.${minor}.${patch}` };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return 0;
}

export function isAllowedUpdateUrl(rawUrl, { allowHosts = ALLOWED_UPDATE_HOSTS, allowHttpLoopback = false } = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  let url;
  try { url = new URL(rawUrl); } catch { return false; }
  if (url.username || url.password) return false;
  if (allowHttpLoopback && url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')) {
    return true;
  }
  return url.protocol === 'https:' && !url.port && allowHosts.has(url.hostname.toLowerCase());
}

export function isAllowedReleasePageUrl(rawUrl, repoSlug = REPO_SLUG) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  let url;
  try { url = new URL(rawUrl); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  if (url.hostname.toLowerCase() !== 'github.com') return false;
  const expectedPrefix = `/${repoSlug}/releases/tag/`;
  if (!url.pathname.startsWith(expectedPrefix)) return false;
  const tag = url.pathname.slice(expectedPrefix.length);
  return Boolean(parseSemver(tag)) && !url.search && !url.hash;
}

async function readBoundedResponse(res, maxBytes) {
  const lenHeader = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    try { await res.body?.cancel?.(); } catch {}
    throw new Error(`Remote payload exceeds size limit (${maxBytes} bytes)`);
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`Remote payload exceeds size limit (${maxBytes} bytes)`);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      total += chunk.length;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw new Error(`Remote payload exceeds size limit (${maxBytes} bytes)`);
      }
      chunks.push(chunk);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return Buffer.concat(chunks, total);
}

export async function safeFetchBuffer(
  startUrl,
  {
    fetchFn = fetch,
    maxBytes = MAX_SUMS_BYTES,
    timeoutMs = 15_000,
    headers = {},
    allowHosts = ALLOWED_UPDATE_HOSTS,
    allowHttpLoopback = false
  } = {}
) {
  let currentUrl = startUrl;
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedUpdateUrl(currentUrl, { allowHosts, allowHttpLoopback })) {
      throw new Error(`Disallowed update URL: ${currentUrl}`);
    }
    const res = await fetchFn(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers,
      signal
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location');
      try { await res.body?.cancel?.(); } catch {}
      if (!loc) throw new Error(`Redirect missing Location header (${res.status})`);
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    if (!res.ok) {
      try { await res.body?.cancel?.(); } catch {}
      const err = new Error(`HTTP ${res.status} fetching update resource`);
      err.status = res.status;
      throw err;
    }
    const body = await readBoundedResponse(res, maxBytes);
    return { status: res.status, url: currentUrl, body };
  }
  throw new Error('Too many redirects fetching update resource');
}

export function parseSha256Sums(rawText) {
  const map = new Map();
  for (const rawLine of String(rawText || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line);
    if (!m) continue;
    map.set(m[2].trim(), m[1].toLowerCase());
  }
  return map;
}

export function verifySha256(buf, expectedHex) {
  if (!SHA256_HEX_RE.test(String(expectedHex || ''))) return false;
  const actual = createHash('sha256').update(buf).digest();
  const expected = Buffer.from(expectedHex.toLowerCase(), 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function readTarString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const nul = slice.indexOf(0);
  return (nul >= 0 ? slice.subarray(0, nul) : slice).toString('utf8');
}

function parseTarOctal(buf, start, len) {
  const raw = readTarString(buf, start, len).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) throw new Error(`Invalid tar octal field: ${raw}`);
  const val = Number.parseInt(raw, 8);
  if (!Number.isSafeInteger(val) || val < 0) throw new Error('Tar numeric field overflow');
  return val;
}

function verifyTarChecksum(header) {
  const stored = parseTarOctal(header, 148, 8);
  let unsignedSum = 0;
  for (let i = 0; i < 512; i++) {
    unsignedSum += (i >= 148 && i < 156) ? 32 : header[i];
  }
  if (unsignedSum !== stored) throw new Error('Tar header checksum mismatch');
}

function parsePaxRecords(data) {
  const out = Object.create(null);
  let i = 0;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp <= i) throw new Error('Malformed PAX header: missing length delimiter');
    const lenStr = data.subarray(i, sp).toString('ascii');
    if (!/^\d+$/.test(lenStr)) throw new Error(`Malformed PAX header length: ${lenStr}`);
    const len = Number.parseInt(lenStr, 10);
    if (!Number.isSafeInteger(len) || len < (sp - i) + 3 || i + len > data.length) {
      throw new Error('Malformed PAX header: out-of-bounds record length');
    }
    if (data[i + len - 1] !== 0x0a) {
      throw new Error('Malformed PAX header: missing trailing newline');
    }
    const recordBuf = data.subarray(sp + 1, i + len - 1);
    const eq = recordBuf.indexOf(0x3d);
    if (eq <= 0) throw new Error('Malformed PAX header: missing key=value separator');
    const key = recordBuf.subarray(0, eq).toString('utf8');
    const val = recordBuf.subarray(eq + 1).toString('utf8');
    out[key] = val;
    i += len;
  }
  return out;
}

function normalizeArchiveRelPath(rawName, expectedRoot) {
  if (typeof rawName !== 'string' || !rawName || rawName.includes('\0') || rawName.includes('\\')) {
    throw new Error(`Unsafe archive path: ${rawName}`);
  }
  const cleaned = rawName.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.startsWith('/') || /^[a-zA-Z]:/.test(cleaned)) {
    throw new Error(`Absolute archive path rejected: ${rawName}`);
  }
  const parts = cleaned.split('/');
  if (parts.some(p => !p || p === '.' || p === '..')) {
    throw new Error(`Path traversal rejected: ${rawName}`);
  }
  if (parts[0] !== expectedRoot) {
    throw new Error(`Archive entry outside expected root (${expectedRoot}): ${rawName}`);
  }
  return parts.slice(1).join('/');
}

export function extractSafeTarGz(gzBuf, { expectedRoot = PLUGIN_ID } = {}) {
  const tarBuf = gunzipSync(gzBuf, { maxOutputLength: MAX_EXTRACTED_BYTES });
  const files = new Map();
  const seenLower = new Set();
  let totalBytes = 0;
  let offset = 0;
  let nextPax = null;
  let nextLongName = '';

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    if (header.every(b => b === 0)) break;
    verifyTarChecksum(header);

    const typeFlag = String.fromCharCode(header[156]);
    const rawSize = parseTarOctal(header, 124, 12);
    const mode = parseTarOctal(header, 100, 8);
    const rawName = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const isMeta = typeFlag === 'x' || typeFlag === 'g' || typeFlag === 'L';
    let entryName = prefix ? `${prefix}/${rawName}` : rawName;
    let entrySize = rawSize;
    if (!isMeta && nextPax && nextPax.size !== undefined) {
      if (!/^\d+$/.test(nextPax.size)) {
        throw new Error(`Invalid PAX size override: ${nextPax.size}`);
      }
      entrySize = Number.parseInt(nextPax.size, 10);
      if (!Number.isSafeInteger(entrySize) || entrySize > MAX_EXTRACTED_BYTES) {
        throw new Error('Tar entry exceeds maximum extracted size');
      }
    }

    offset += 512;
    const dataEnd = offset + entrySize;
    if (dataEnd > tarBuf.length) throw new Error('Truncated tar archive');
    const data = tarBuf.subarray(offset, dataEnd);
    offset += Math.ceil(entrySize / 512) * 512;

    if (typeFlag === 'x') {
      nextPax = parsePaxRecords(data);
      continue;
    }
    if (typeFlag === 'g') continue;
    if (typeFlag === 'L') {
      nextLongName = data.toString('utf8').replace(/\0+$/, '');
      continue;
    }

    if (nextPax?.path) entryName = nextPax.path;
    if (nextLongName) entryName = nextLongName;
    nextPax = null;
    nextLongName = '';

    if (typeFlag === '5') {
      normalizeArchiveRelPath(entryName, expectedRoot);
      continue;
    }
    if (typeFlag !== '0' && typeFlag !== '\0') {
      throw new Error(`Disallowed tar entry type '${typeFlag}' for ${entryName}`);
    }

    const relPath = normalizeArchiveRelPath(entryName, expectedRoot);
    if (!relPath) continue;
    const topSegment = relPath.split('/')[0];
    if (!ALLOWED_RUNTIME_TOP.has(topSegment)) continue;

    const lowerRel = relPath.toLowerCase();
    if (files.has(relPath) || seenLower.has(lowerRel)) {
      throw new Error(`Duplicate archive entry: ${relPath}`);
    }
    seenLower.add(lowerRel);
    if (files.size >= MAX_EXTRACTED_FILES) throw new Error('Archive exceeds maximum file count');
    totalBytes += data.length;
    if (totalBytes > MAX_EXTRACTED_BYTES) throw new Error('Archive exceeds maximum extracted size');

    files.set(relPath, { data: Buffer.from(data), mode });
  }
  return files;
}

export function validateExtractedRelease(files, expectedVersion) {
  for (const req of REQUIRED_RUNTIME_FILES) {
    if (!files.has(req)) throw new Error(`Release archive missing required file: ${req}`);
  }
  const rawManifest = files.get('plugin.json').data.toString('utf8').replace(/^\uFEFF/, '');
  const manifest = JSON.parse(rawManifest);
  if (manifest?.name !== PLUGIN_ID) {
    throw new Error(`Unexpected plugin name in archive: ${manifest?.name}`);
  }
  const parsedVer = parseSemver(manifest?.version);
  if (!parsedVer) throw new Error(`Invalid version in archive plugin.json: ${manifest?.version}`);
  if (expectedVersion && parsedVer.normalized !== parseSemver(expectedVersion)?.normalized) {
    throw new Error(`Archive version mismatch: expected ${expectedVersion}, got ${parsedVer.normalized}`);
  }
  return { manifest, version: parsedVer.normalized };
}

export function readInstalledVersion(pluginRoot) {
  try {
    const manifestPath = join(pluginRoot, 'plugin.json');
    const st = lstatSync(manifestPath);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_SUMS_BYTES) return '0.0.0';
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    return parseSemver(parsed?.version)?.normalized || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function assertNotSymlinkLocal(targetPath) {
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

function assertContained(realRoot, targetPath) {
  const realTarget = realpathSync(targetPath);
  const rel = relative(
    process.platform === 'win32' ? realRoot.toLowerCase() : realRoot,
    process.platform === 'win32' ? realTarget.toLowerCase() : realTarget
  );
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Target path escapes plugin root: ${targetPath}`);
  }
}

function ensureSafeSubdir(realRoot, dirPath) {
  const st = assertNotSymlinkLocal(dirPath);
  if (st) {
    if (!st.isDirectory()) throw new Error(`Expected directory at ${dirPath}`);
    assertContained(realRoot, dirPath);
    return;
  }
  const parent = dirname(dirPath);
  if (parent !== dirPath && parent.length >= realRoot.length) {
    ensureSafeSubdir(realRoot, parent);
  }
  mkdirSync(dirPath, { mode: 0o755 });
  assertContained(realRoot, dirPath);
}

function collectExistingRuntimeFiles(rootDir, relBase = '', acc = []) {
  const full = relBase ? join(rootDir, relBase) : rootDir;
  const st = assertNotSymlinkLocal(full);
  if (!st) return acc;
  if (st.isFile()) {
    acc.push(relBase.replace(/\\/g, '/'));
    return acc;
  }
  if (!st.isDirectory()) return acc;
  for (const name of readdirSync(full)) {
    const childRel = relBase ? `${relBase}/${name}` : name;
    if (!relBase && !ALLOWED_RUNTIME_TOP.has(name)) continue;
    collectExistingRuntimeFiles(rootDir, childRel, acc);
  }
  return acc;
}

const LOCK_SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function ensureSafeDirectory(dirPath) {
  const st = assertNotSymlinkLocal(dirPath);
  if (st) {
    if (!st.isDirectory()) throw new Error(`Expected directory at ${dirPath}`);
  } else {
    mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
  const checked = assertNotSymlinkLocal(dirPath);
  if (!checked || !checked.isDirectory()) throw new Error(`Invalid directory: ${dirPath}`);
  return realpathSync(dirPath);
}

function tryReclaimStaleUpdateLock(realDir, lockPath, staleMs) {
  const reclaimPath = join(realDir, '.update.lock.reclaim');
  assertNotSymlinkLocal(reclaimPath);
  let rfd = -1;
  try {
    rfd = openSync(reclaimPath, 'wx', 0o600);
    closeSync(rfd);
    rfd = -1;
  } catch (err) {
    if (rfd >= 0) { try { closeSync(rfd); } catch {} }
    if (err?.code === 'EEXIST') {
      const rSt = assertNotSymlinkLocal(reclaimPath);
      if (rSt && rSt.isFile() && Date.now() - rSt.mtimeMs > staleMs) {
        try { rmSync(reclaimPath, RM_RETRY_OPTS); } catch {}
      }
    }
    return false;
  }
  try {
    const st = assertNotSymlinkLocal(lockPath);
    if (st && st.isFile() && Date.now() - st.mtimeMs > staleMs) {
      rmSync(lockPath, RM_RETRY_OPTS);
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    try { rmSync(reclaimPath, RM_RETRY_OPTS); } catch {}
  }
}

async function withUpdateLock(dirPath, fn, { timeoutMs = 4000, staleMs = 120_000 } = {}) {
  const realDir = ensureSafeDirectory(dirPath);
  const lockPath = join(realDir, '.update.lock');
  const token = `${process.pid}:${randomUUID()}`;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let acquired = false;
  let winTransient = 0;

  while (!acquired) {
    let fd = -1;
    let created = false;
    try {
      assertNotSymlinkLocal(lockPath);
      fd = openSync(lockPath, 'wx', 0o600);
      created = true;
      assertNotSymlinkLocal(lockPath);
      writeFileSync(fd, JSON.stringify({ pid: process.pid, token, ts: Date.now() }), 'utf8');
      closeSync(fd);
      fd = -1;
      acquired = true;
    } catch (err) {
      if (fd >= 0) { try { closeSync(fd); } catch {} }
      if (created) {
        if (err?.code !== 'ESYMLINK') { try { rmSync(lockPath, RM_RETRY_OPTS); } catch {} }
        throw err;
      }
      if (process.platform === 'win32' && ['EBUSY', 'EPERM', 'EACCES'].includes(err?.code) && winTransient < 8 && Date.now() < deadline) {
        winTransient += 1;
        await new Promise(r => setTimeout(r, 20));
        continue;
      }
      if (err?.code !== 'EEXIST') throw err;
      const st = assertNotSymlinkLocal(lockPath);
      if (st && Date.now() - st.mtimeMs > staleMs) {
        if (tryReclaimStaleUpdateLock(realDir, lockPath, staleMs)) continue;
      }
      if (Date.now() >= deadline) {
        const busyErr = new Error('另一个更新进程正在执行，请稍后再试');
        busyErr.code = 'EUPDATELOCKED';
        throw busyErr;
      }
      await new Promise(r => setTimeout(r, 25));
    }
  }

  try {
    return await fn();
  } finally {
    try {
      const st = assertNotSymlinkLocal(lockPath);
      if (st?.isFile() && readFileSync(lockPath, 'utf8').includes(token)) {
        rmSync(lockPath, RM_RETRY_OPTS);
      }
    } catch {}
  }
}

function writeFileInPlaceSafe(realRoot, destPath, buf, isExec) {
  ensureSafeSubdir(realRoot, dirname(destPath));
  const existing = assertNotSymlinkLocal(destPath);
  if (existing && !existing.isFile()) throw new Error(`Cannot overwrite non-file: ${destPath}`);
  const tmpPath = `${destPath}.${process.pid}.${randomUUID()}.upd.tmp`;
  try {
    writeFileSync(tmpPath, buf, { mode: isExec ? 0o755 : 0o644 });
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        renameSync(tmpPath, destPath);
        break;
      } catch (err) {
        if (attempt === 3 || !['EBUSY', 'EPERM', 'EACCES'].includes(err?.code)) throw err;
        Atomics.wait(LOCK_SLEEP_BUF, 0, 0, 25 * (attempt + 1));
      }
    }
    if (isExec && process.platform !== 'win32') {
      try { chmodSync(destPath, 0o755); } catch {}
    }
  } finally {
    try { rmSync(tmpPath, RM_RETRY_OPTS); } catch {}
  }
}

export function syncExtractedFilesToPluginRoot(pluginRoot, files, { backupParentDir } = {}) {
  const rootSt = assertNotSymlinkLocal(pluginRoot);
  if (!rootSt || !rootSt.isDirectory()) throw new Error(`Plugin root is not a valid directory: ${pluginRoot}`);
  const realRoot = realpathSync(pluginRoot);
  const existingFiles = collectExistingRuntimeFiles(realRoot);

  const realBackupBase = ensureSafeDirectory(backupParentDir || dirname(realRoot));
  const backupDir = join(realBackupBase, `.ptmod-memo-backup-${process.pid}-${randomUUID()}`);
  mkdirSync(backupDir, { mode: 0o700 });
  assertContained(realBackupBase, backupDir);

  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const normKey = rel => (caseInsensitive ? rel.toLowerCase() : rel);
  const incomingKeys = new Set([...files.keys()].map(normKey));
  const existingKeys = new Set(existingFiles.map(normKey));

  const backedUp = [];
  const writtenFiles = [];
  const removedFiles = [];
  try {
    for (const rel of existingFiles) {
      const src = join(realRoot, ...rel.split('/'));
      const st = assertNotSymlinkLocal(src);
      if (!st || !st.isFile()) continue;
      const dst = join(backupDir, ...rel.split('/'));
      mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
      cpSync(src, dst);
      backedUp.push({ rel, mode: st.mode });
    }

    const orderedEntries = [...files.entries()].sort(([a], [b]) => {
      if (a === 'plugin.json') return 1;
      if (b === 'plugin.json') return -1;
      return a.localeCompare(b);
    });

    for (const [rel, entry] of orderedEntries) {
      const destPath = join(realRoot, ...rel.split('/'));
      const isExec = rel === 'bin/memo.mjs' || Boolean(entry.mode & 0o111);
      writeFileInPlaceSafe(realRoot, destPath, entry.data, isExec);
      writtenFiles.push(rel);
    }

    for (const rel of existingFiles) {
      if (incomingKeys.has(normKey(rel))) continue;
      const stalePath = join(realRoot, ...rel.split('/'));
      const st = assertNotSymlinkLocal(stalePath);
      if (st?.isFile()) {
        rmSync(stalePath, RM_RETRY_OPTS);
        removedFiles.push(rel);
      }
    }
  } catch (err) {
    if (writtenFiles.length > 0 || removedFiles.length > 0) {
      for (const item of backedUp) {
        try {
          const bak = join(backupDir, ...item.rel.split('/'));
          const dst = join(realRoot, ...item.rel.split('/'));
          const isExec = item.rel === 'bin/memo.mjs' || Boolean(item.mode & 0o111);
          writeFileInPlaceSafe(realRoot, dst, readFileSync(bak), isExec);
        } catch {}
      }
      for (const rel of writtenFiles) {
        if (existingKeys.has(normKey(rel))) continue;
        try { rmSync(join(realRoot, ...rel.split('/')), RM_RETRY_OPTS); } catch {}
      }
    }
    throw err;
  } finally {
    try { rmSync(backupDir, { ...RM_RETRY_OPTS, recursive: true }); } catch {}
  }
  return { writtenCount: writtenFiles.length, removedCount: removedFiles.length };
}

export function resolveUpdateStatePath(options = {}) {
  return join(resolveMemoDataDir(options), 'update-state.json');
}

function defaultUpdatePrefs() {
  return {
    version: 1,
    autoCheck: true,
    dismissedVersion: '',
    lastCheckedAt: 0,
    latestVersion: '',
    releaseUrl: '',
    releaseNotes: '',
    lastError: ''
  };
}

export function loadUpdatePrefs(statePath) {
  try {
    const dirSt = assertNotSymlinkLocal(dirname(statePath));
    if (!dirSt || !dirSt.isDirectory()) return defaultUpdatePrefs();
    const st = assertNotSymlinkLocal(statePath);
    if (!st || !st.isFile() || st.size > MAX_SUMS_BYTES) return defaultUpdatePrefs();
    assertContained(realpathSync(dirname(statePath)), statePath);
    const raw = JSON.parse(readFileSync(statePath, 'utf8').replace(/^\uFEFF/, ''));
    const latest = parseSemver(raw?.latestVersion)?.normalized || '';
    const dismissed = parseSemver(raw?.dismissedVersion)?.normalized || '';
    const releaseUrl = isAllowedReleasePageUrl(raw?.releaseUrl) ? raw.releaseUrl : '';
    return {
      version: 1,
      autoCheck: raw?.autoCheck !== false,
      dismissedVersion: dismissed,
      lastCheckedAt: Number.isFinite(Number(raw?.lastCheckedAt)) && Number(raw?.lastCheckedAt) >= 0 ? Number(raw.lastCheckedAt) : 0,
      latestVersion: latest,
      releaseUrl,
      releaseNotes: typeof raw?.releaseNotes === 'string' ? raw.releaseNotes.slice(0, 600) : '',
      lastError: typeof raw?.lastError === 'string' ? raw.lastError.slice(0, 240) : ''
    };
  } catch {
    return defaultUpdatePrefs();
  }
}

function summarizeReleaseNotes(rawBody) {
  if (typeof rawBody !== 'string' || !rawBody.trim()) return '';
  const lines = rawBody
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(l => l.replace(/^#+\s*/, '').trim())
    .filter(Boolean);
  return lines.slice(0, 3).join(' · ').slice(0, 220);
}

export async function fetchLatestReleaseInfo({
  repoSlug = REPO_SLUG,
  currentVersion = '1.0.0',
  githubBaseUrl = 'https://github.com',
  apiBaseUrl = 'https://api.github.com',
  fetchFn = fetch,
  allowHttpLoopback = false
} = {}) {
  const latestUrl = `${githubBaseUrl.replace(/\/+$/, '')}/${repoSlug}/releases/latest`;
  if (!isAllowedUpdateUrl(latestUrl, { allowHttpLoopback })) {
    throw new Error(`Disallowed release check URL: ${latestUrl}`);
  }
  const headers = { 'User-Agent': `${PLUGIN_ID}/${currentVersion}` };
  const res = await fetchFn(latestUrl, {
    method: 'GET',
    redirect: 'manual',
    headers,
    signal: AbortSignal.timeout(10_000)
  });
  try { await res.body?.cancel?.(); } catch {}

  let tag = '';
  let releaseUrl = '';
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers?.get?.('location') || '';
    if (!loc) throw new Error(`Redirect missing Location header (${res.status})`);
    let resolved;
    try {
      resolved = new URL(loc, latestUrl);
    } catch {
      throw new Error('Malformed redirect Location URL');
    }
    const expectedOrigin = new URL(latestUrl).origin;
    if (
      !isAllowedUpdateUrl(resolved.toString(), { allowHttpLoopback }) ||
      resolved.origin !== expectedOrigin ||
      resolved.search ||
      resolved.hash
    ) {
      throw new Error(`Disallowed release redirect target: ${resolved.origin}`);
    }
    const prefix = `/${repoSlug}/releases/tag/`;
    if (!resolved.pathname.startsWith(prefix)) {
      return { latestVersion: '', tag: '', releaseUrl: '', releaseNotes: '' };
    }
    const candidateTag = resolved.pathname.slice(prefix.length).replace(/\/+$/, '');
    const parsed = parseSemver(candidateTag);
    if (!parsed) throw new Error(`Invalid release tag from redirect: ${candidateTag}`);
    tag = candidateTag.startsWith('v') ? candidateTag : `v${parsed.normalized}`;
    releaseUrl = `${githubBaseUrl.replace(/\/+$/, '')}/${repoSlug}/releases/tag/${tag}`;
  } else if (res.status === 200 || res.status === 404) {
    return { latestVersion: '', tag: '', releaseUrl: '', releaseNotes: '' };
  } else {
    throw new Error(`GitHub release check failed (HTTP ${res.status})`);
  }

  const latestVersion = parseSemver(tag).normalized;
  let releaseNotes = '';
  if (compareSemver(latestVersion, currentVersion) > 0 && apiBaseUrl) {
    try {
      const apiUrl = `${apiBaseUrl.replace(/\/+$/, '')}/repos/${repoSlug}/releases/tags/${tag}`;
      const apiRes = await safeFetchBuffer(apiUrl, {
        fetchFn,
        maxBytes: MAX_NOTES_JSON_BYTES,
        timeoutMs: 5_000,
        headers: { ...headers, Accept: 'application/vnd.github+json' },
        allowHttpLoopback
      });
      const meta = JSON.parse(apiRes.body.toString('utf8'));
      releaseNotes = summarizeReleaseNotes(meta?.body || meta?.name || '');
    } catch {
      releaseNotes = '';
    }
  }
  return { latestVersion, tag, releaseUrl, releaseNotes };
}

export function createUpdater({
  pluginRoot,
  statePath = resolveUpdateStatePath(),
  repoSlug = REPO_SLUG,
  githubBaseUrl = 'https://github.com',
  apiBaseUrl = 'https://api.github.com',
  checkIntervalMs = DEFAULT_CHECK_INTERVAL_MS,
  startupDelayMs = DEFAULT_STARTUP_DELAY_MS,
  lockTimeoutMs = 4000,
  fetchFn = fetch,
  allowHttpLoopback = false,
  allowGitRepoUpdate = false,
  onApplied = () => {},
  onLog = () => {}
} = {}) {
  let currentVersion = readInstalledVersion(pluginRoot);
  let prefs = loadUpdatePrefs(statePath);
  let phase = 'idle'; // idle | checking | available | up-to-date | downloading | applying | reloading | error
  let message = '';
  let checkingPromise = null;
  let applying = false;
  let startupTimer = null;
  let dailyTimer = null;
  let statusRev = 0;
  const listeners = new Set();

  const hasUpdate = () => Boolean(prefs.latestVersion && compareSemver(prefs.latestVersion, currentVersion) > 0);

  if (hasUpdate()) phase = 'available';

  const reloadPrefsFromDisk = () => {
    prefs = loadUpdatePrefs(statePath);
    if (phase === 'idle' && hasUpdate()) phase = 'available';
    else if (phase === 'available' && !hasUpdate()) phase = 'idle';
  };

  const savePrefs = (nextPrefs = prefs, { throwOnError = false } = {}) => {
    try {
      atomicWriteJson(statePath, nextPrefs);
      prefs = nextPrefs;
      return true;
    } catch (err) {
      if (throwOnError) throw err;
      return false;
    }
  };

  const getStatus = () => {
    const updateReady = hasUpdate();
    const dismissed = Boolean(updateReady && prefs.dismissedVersion === prefs.latestVersion);
    return {
      rev: statusRev,
      currentVersion,
      latestVersion: prefs.latestVersion,
      updateAvailable: updateReady,
      dismissed,
      autoCheck: prefs.autoCheck,
      lastCheckedAt: prefs.lastCheckedAt,
      releaseUrl: prefs.releaseUrl,
      releaseNotes: prefs.releaseNotes,
      phase,
      message,
      busy: phase === 'checking' || phase === 'downloading' || phase === 'applying' || phase === 'reloading'
    };
  };

  const emit = () => {
    statusRev += 1;
    const snap = getStatus();
    for (const fn of listeners) { try { fn(snap); } catch {} }
    return snap;
  };

  const checkForUpdates = async ({ manual = false, allowDuringApply = false } = {}) => {
    if (phase === 'reloading') {
      return { ok: false, code: 'update-reloading', error: '更新已完成，正在重载中', status: getStatus() };
    }
    if (applying && !allowDuringApply) {
      return { ok: false, code: 'update-busy', error: '正在执行热更新，请稍候', status: getStatus() };
    }
    if (checkingPromise) return checkingPromise;
    currentVersion = readInstalledVersion(pluginRoot);
    reloadPrefsFromDisk();
    const prevPhase = phase;
    if (manual) {
      phase = 'checking';
      message = '正在检查更新…';
      emit();
    }
    const run = (async () => {
      try {
        const info = await fetchLatestReleaseInfo({
          repoSlug,
          currentVersion,
          githubBaseUrl,
          apiBaseUrl,
          fetchFn,
          allowHttpLoopback
        });
        if (phase === 'reloading') {
          return { ok: false, code: 'update-reloading', error: '更新已完成，正在重载中', status: getStatus() };
        }
        if (phase === 'downloading' || phase === 'applying') {
          return { ok: false, code: 'update-busy', error: '正在执行热更新，请稍候', status: getStatus() };
        }
        reloadPrefsFromDisk();
        const nextPrefs = {
          ...prefs,
          lastCheckedAt: Date.now(),
          latestVersion: info.latestVersion || prefs.latestVersion,
          releaseUrl: info.releaseUrl || prefs.releaseUrl,
          releaseNotes: info.releaseNotes || (info.latestVersion === prefs.latestVersion ? prefs.releaseNotes : ''),
          lastError: ''
        };
        if (manual && nextPrefs.latestVersion && nextPrefs.dismissedVersion === nextPrefs.latestVersion) {
          nextPrefs.dismissedVersion = '';
        }
        if (!savePrefs(nextPrefs)) prefs = nextPrefs;
        if (hasUpdate()) {
          phase = 'available';
          message = '';
          onLog(`new release available: v${prefs.latestVersion} (current v${currentVersion})`);
          return { ok: true, status: emit() };
        }
        if (manual) {
          phase = 'up-to-date';
          message = `当前已是最新版本 (v${currentVersion})`;
          const snap = emit();
          phase = 'idle';
          message = '';
          return { ok: true, status: snap };
        }
        phase = 'idle';
        message = '';
        return { ok: true, status: emit() };
      } catch (err) {
        if (phase === 'reloading') {
          return { ok: false, code: 'update-reloading', error: '更新已完成，正在重载中', status: getStatus() };
        }
        if (phase === 'downloading' || phase === 'applying') {
          return { ok: false, code: 'update-busy', error: '正在执行热更新，请稍候', status: getStatus() };
        }
        const errMsg = err?.message || '检查更新失败';
        reloadPrefsFromDisk();
        const nextPrefs = { ...prefs, lastError: errMsg.slice(0, 240) };
        if (!savePrefs(nextPrefs)) prefs = nextPrefs;
        if (manual) {
          phase = 'error';
          message = `检查更新失败：${errMsg}`;
          return { ok: false, code: 'check-failed', error: errMsg, status: emit() };
        }
        phase = hasUpdate() ? 'available' : prevPhase === 'checking' ? 'idle' : prevPhase;
        return { ok: false, code: 'check-failed', error: errMsg, status: getStatus() };
      }
    })();
    checkingPromise = run;
    try {
      return await run;
    } finally {
      if (checkingPromise === run) checkingPromise = null;
    }
  };

  const applyUpdate = async () => {
    if (phase === 'reloading') {
      return { ok: false, code: 'update-reloading', error: '更新已完成，正在重载中', status: getStatus() };
    }
    if (applying) return { ok: false, code: 'update-busy', error: '更新正在进行中', status: getStatus() };
    applying = true;
    try {
      return await withUpdateLock(dirname(statePath), async () => {
        currentVersion = readInstalledVersion(pluginRoot);
        reloadPrefsFromDisk();
        if (!allowGitRepoUpdate && assertNotSymlinkLocal(join(pluginRoot, '.git'))) {
          throw new Error('检测到当前运行在 Git 开发仓库中，请直接使用 git pull 更新');
        }
        if (!hasUpdate()) {
          const chk = await checkForUpdates({ manual: true, allowDuringApply: true });
          if (!chk.ok) return chk;
          if (!hasUpdate()) {
            return { ok: true, updated: false, status: chk.status };
          }
        }
        const targetVer = prefs.latestVersion;
        if (compareSemver(targetVer, currentVersion) <= 0) {
          phase = 'up-to-date';
          message = `当前已是最新版本 (v${currentVersion})`;
          const snap = emit();
          phase = 'idle';
          message = '';
          return { ok: true, updated: false, status: snap };
        }

        const tag = `v${targetVer}`;
        const archiveName = `${PLUGIN_ID}-${tag}.tar.gz`;
        const baseDownload = `${githubBaseUrl.replace(/\/+$/, '')}/${repoSlug}/releases/download/${tag}`;
        const headers = { 'User-Agent': `${PLUGIN_ID}/${currentVersion}` };

        phase = 'downloading';
        message = `正在下载并校验 ${tag}…`;
        emit();

        const sumsRes = await safeFetchBuffer(`${baseDownload}/SHA256SUMS.txt`, {
          fetchFn,
          maxBytes: MAX_SUMS_BYTES,
          timeoutMs: 15_000,
          headers,
          allowHttpLoopback
        });
        const sums = parseSha256Sums(sumsRes.body.toString('utf8'));
        const expectedSha = sums.get(archiveName);
        if (!expectedSha) throw new Error(`SHA256SUMS.txt 中缺少 ${archiveName} 的校验值`);

        const arcRes = await safeFetchBuffer(`${baseDownload}/${archiveName}`, {
          fetchFn,
          maxBytes: MAX_ARCHIVE_BYTES,
          timeoutMs: 30_000,
          headers,
          allowHttpLoopback
        });
        if (!verifySha256(arcRes.body, expectedSha)) {
          throw new Error('安装包 SHA-256 校验失败，已中止更新');
        }

        phase = 'applying';
        message = `校验通过，正在写入 ${tag}…`;
        emit();

        const extracted = extractSafeTarGz(arcRes.body, { expectedRoot: PLUGIN_ID });
        const validated = validateExtractedRelease(extracted, targetVer);

        const backupParentDir = ensureSafeDirectory(dirname(statePath));
        syncExtractedFilesToPluginRoot(pluginRoot, extracted, { backupParentDir });

        const fromVersion = currentVersion;
        currentVersion = validated.version;
        reloadPrefsFromDisk();
        prefs = {
          ...prefs,
          dismissedVersion: '',
          latestVersion: validated.version,
          lastCheckedAt: Date.now(),
          lastError: ''
        };
        savePrefs();

        phase = 'reloading';
        message = `已更新至 v${validated.version}，正在热重载…`;
        const finalStatus = emit();
        onLog(`applied verified hot-update v${fromVersion} -> v${validated.version}`);
        try {
          await Promise.resolve(onApplied({ fromVersion, toVersion: validated.version }));
        } catch (cbErr) {
          onLog(`post-update reload callback error: ${cbErr?.message || cbErr}`);
        }
        return { ok: true, updated: true, fromVersion, toVersion: validated.version, status: finalStatus };
      }, { timeoutMs: lockTimeoutMs });
    } catch (err) {
      const errMsg = err?.message || '热更新失败';
      reloadPrefsFromDisk();
      prefs = { ...prefs, lastError: errMsg.slice(0, 240) };
      savePrefs();
      phase = 'error';
      message = `更新失败：${errMsg}`;
      onLog(`update failed: ${errMsg}`);
      return {
        ok: false,
        code: err?.code === 'EUPDATELOCKED' ? 'update-busy' : 'update-failed',
        error: errMsg,
        status: emit()
      };
    } finally {
      applying = false;
    }
  };

  const handleAction = async action => {
    if (!action || typeof action !== 'object') {
      return { ok: false, code: 'invalid-action', error: '无效更新操作', status: getStatus() };
    }
    switch (action.type) {
      case 'update.get':
        reloadPrefsFromDisk();
        return { ok: true, status: getStatus() };
      case 'update.check':
        return checkForUpdates({ manual: true });
      case 'update.apply':
        return applyUpdate();
      case 'update.dismiss': {
        try {
          reloadPrefsFromDisk();
          if (action.version !== '') {
            const ver = parseSemver(action.version || prefs.latestVersion)?.normalized || '';
            const nextPrefs = { ...prefs, dismissedVersion: ver };
            savePrefs(nextPrefs, { throwOnError: true });
          }
        } catch (err) {
          return { ok: false, code: 'write-failed', error: err?.message || '保存更新偏好失败', status: getStatus() };
        }
        if (phase === 'error' || phase === 'up-to-date') {
          phase = hasUpdate() ? 'available' : 'idle';
          message = '';
        }
        return { ok: true, status: emit() };
      }
      case 'update.setAutoCheck': {
        try {
          reloadPrefsFromDisk();
          const nextPrefs = { ...prefs, autoCheck: Boolean(action.enabled) };
          savePrefs(nextPrefs, { throwOnError: true });
        } catch (err) {
          return { ok: false, code: 'write-failed', error: err?.message || '保存自动检查开关失败', status: getStatus() };
        }
        return { ok: true, status: emit() };
      }
      default:
        return { ok: false, code: 'unknown-action', error: '不支持的更新操作', status: getStatus() };
    }
  };

  const maybeAutoCheck = () => {
    if (phase === 'reloading' || applying || checkingPromise) return;
    reloadPrefsFromDisk();
    if (!prefs.autoCheck) return;
    if (Date.now() - prefs.lastCheckedAt < checkIntervalMs) return;
    void checkForUpdates({ manual: false });
  };

  const start = () => {
    if (startupTimer || dailyTimer) return;
    if (startupDelayMs >= 0) {
      startupTimer = setTimeout(() => {
        startupTimer = null;
        maybeAutoCheck();
      }, startupDelayMs);
      startupTimer.unref?.();
    }
    if (checkIntervalMs > 0) {
      dailyTimer = setInterval(() => { maybeAutoCheck(); }, Math.min(checkIntervalMs, 6 * 60 * 60 * 1000));
      dailyTimer.unref?.();
    }
  };

  const stop = () => {
    if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
    if (dailyTimer) { clearInterval(dailyTimer); dailyTimer = null; }
  };

  return {
    getStatus,
    checkForUpdates,
    applyUpdate,
    handleAction,
    start,
    stop,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    }
  };
}
