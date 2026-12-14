import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isAllowedCdpWsUrl,
  isHubPageUrl,
  isHubTarget,
  readDebugPort
} from '../lib/cdp-bridge.mjs';

test('readDebugPort validates strict numeric ports and rejects junk or oversized files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cdp-test-'));
  try {
    const validFile = join(dir, 'DevToolsActivePort');
    writeFileSync(validFile, '14722\n/devtools/browser/abc\n', 'utf8');
    assert.equal(readDebugPort(validFile), 14722);

    writeFileSync(validFile, '14722abc\n', 'utf8');
    assert.equal(readDebugPort(validFile), 0);

    writeFileSync(validFile, '99999\n', 'utf8');
    assert.equal(readDebugPort(validFile), 0);

    writeFileSync(validFile, '1'.repeat(5000), 'utf8');
    assert.equal(readDebugPort(validFile), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isAllowedCdpWsUrl enforces ws loopback, exact port, and page target path', () => {
  assert.equal(isAllowedCdpWsUrl('ws://127.0.0.1:14722/devtools/page/ABC_123-def', 14722), true);
  assert.equal(isAllowedCdpWsUrl('ws://localhost:14722/devtools/page/ABC', 14722), true);
  assert.equal(isAllowedCdpWsUrl('ws://127.0.0.1:9999/devtools/page/ABC', 14722), false);
  assert.equal(isAllowedCdpWsUrl('wss://127.0.0.1:14722/devtools/page/ABC', 14722), false);
  assert.equal(isAllowedCdpWsUrl('ws://evil.example:14722/devtools/page/ABC', 14722), false);
  assert.equal(isAllowedCdpWsUrl('ws://user:pass@127.0.0.1:14722/devtools/page/ABC', 14722), false);
  assert.equal(isAllowedCdpWsUrl('ws://127.0.0.1:14722/devtools/browser/ABC', 14722), false);
  assert.equal(isAllowedCdpWsUrl('ws://127.0.0.1:14722/devtools/page/ABC?x=1', 14722), false);
});

test('isHubPageUrl and isHubTarget reject non-loopback origins and auth screens', () => {
  assert.equal(isHubPageUrl('http://127.0.0.1:5173/c/abc123'), true);
  assert.equal(isHubPageUrl('https://localhost/c/abc123'), true);
  assert.equal(isHubPageUrl('http://127.0.0.1:5173/login'), false);
  assert.equal(isHubPageUrl('https://example.com/c/abc123'), false);

  const okTarget = {
    type: 'page',
    title: 'Project - Antigravity',
    url: 'http://127.0.0.1:5173/c/conv1',
    webSocketDebuggerUrl: 'ws://127.0.0.1:14722/devtools/page/P1'
  };
  assert.equal(isHubTarget(okTarget, 14722), true);
  assert.equal(isHubTarget({ ...okTarget, webSocketDebuggerUrl: 'ws://evil.example:14722/devtools/page/P1' }, 14722), false);
  assert.equal(isHubTarget({ ...okTarget, url: 'https://google.com/' }, 14722), false);
});
