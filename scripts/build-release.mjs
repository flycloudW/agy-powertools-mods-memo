import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pluginJson = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
const version = pluginJson.version;
const pluginId = pluginJson.name;

const distDir = join(root, 'dist');
const stageDir = join(distDir, pluginId);
rmSync(distDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

const filesToInclude = [
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'install.ps1',
  'uninstall.ps1',
  'install.sh',
  'uninstall.sh',
  'assets',
  'bin',
  'lib',
  'sidecars',
  'skills'
];

for (const rel of filesToInclude) {
  const src = join(root, rel);
  if (!existsSync(src)) throw new Error(`Missing release file: ${rel}`);
  cpSync(src, join(stageDir, rel), { recursive: true });
}

const artifacts = [];

const tgzName = `${pluginId}-v${version}.tar.gz`;
const tgzPath = join(distDir, tgzName);
const tarRes = spawnSync('tar', ['-czf', tgzPath, '-C', distDir, pluginId], { stdio: 'inherit' });
if (tarRes.status !== 0) throw new Error(`tar failed with code ${tarRes.status}`);
artifacts.push({ name: tgzName, path: tgzPath });

const zipName = `${pluginId}-v${version}.zip`;
const zipPath = join(distDir, zipName);
if (process.platform === 'win32') {
  const psStage = stageDir.replace(/'/g, "''");
  const psZip = zipPath.replace(/'/g, "''");
  const psRes = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -LiteralPath '${psStage}' -DestinationPath '${psZip}' -Force`],
    { stdio: 'inherit' }
  );
  if (psRes.status === 0 && existsSync(zipPath)) artifacts.push({ name: zipName, path: zipPath });
} else {
  const zipRes = spawnSync('zip', ['-rq', zipPath, pluginId], { cwd: distDir, stdio: 'inherit' });
  if (zipRes.status === 0 && existsSync(zipPath)) artifacts.push({ name: zipName, path: zipPath });
}

const lines = artifacts.map(item => {
  const hash = createHash('sha256').update(readFileSync(item.path)).digest('hex');
  return `${hash}  ${item.name}`;
});
writeFileSync(join(distDir, 'SHA256SUMS.txt'), lines.join('\n') + '\n', 'utf8');
rmSync(stageDir, { recursive: true, force: true });

console.log('[ptmod-memo] Built release artifacts:');
for (const line of lines) console.log(`  ${line}`);
