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

import { createMemoStore } from '../lib/store.mjs';
import { HOST_BINDING_NAME, startCdpBridge } from '../lib/cdp-bridge.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

function createMockCdpClient({ topFrameId = 'F1', initialContextId = 10, getHref = () => 'http://127.0.0.1:5173/c/conv1', onEvaluate } = {}) {
  const listeners = new Set();
  const closeListeners = new Set();
  const sent = [];
  const socket = {
    closed: false,
    addEventListener(ev, fn) { if (ev === 'close') closeListeners.add(fn); },
    close() {
      if (this.closed) return;
      this.closed = true;
      for (const fn of closeListeners) fn();
    }
  };
  const emit = msg => { for (const fn of listeners) fn(msg); };
  const client = {
    socket,
    sent,
    emit,
    onEvent: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    async send(method, params = {}) {
      sent.push({ method, params });
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: topFrameId } } };
      if (method === 'Runtime.enable') {
        if (Number.isInteger(initialContextId)) {
          emit({ method: 'Runtime.executionContextCreated', params: { context: { id: initialContextId, auxData: { isDefault: true, frameId: topFrameId } } } });
        }
        return {};
      }
      if (method === 'Runtime.evaluate') {
        if (onEvaluate) {
          const custom = await onEvaluate(params, emit);
          if (custom !== undefined) return custom;
        }
        if (params.expression === 'location.href') return { result: { value: getHref() } };
        return { result: { value: true } };
      }
      return {};
    }
  };
  return client;
}

function setupBridgeHarness({ client, reinjectDelayMs = 80 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-bridge-reg-'));
  const store = createMemoStore({ filePath: join(dir, 'memo.json') });
  const uiScriptPath = join(dir, 'ui.js');
  writeFileSync(uiScriptPath, 'globalThis.__mockUiLoaded = true;', 'utf8');
  const target = {
    id: 'T1',
    type: 'page',
    title: 'Work - Antigravity',
    url: 'http://127.0.0.1:5173/c/conv1',
    webSocketDebuggerUrl: 'ws://127.0.0.1:14722/devtools/page/T1'
  };
  const bridge = startCdpBridge({
    store,
    uiScriptPath,
    pollMs: 60_000,
    reinjectDelayMs,
    readPortFn: () => 14722,
    listTargetsFn: async () => [target],
    connectCdpFn: async () => client
  });
  return { dir, store, bridge };
}

test('navigation immediately suspends binding actions and state pushes until re-verified', async () => {
  const client = createMockCdpClient();
  const { dir, store, bridge } = setupBridgeHarness({ client, reinjectDelayMs: 90 });
  try {
    await sleep(30);
    assert.equal(bridge.status().verifiedCount, 1);

    client.emit({
      method: 'Runtime.bindingCalled',
      params: { name: HOST_BINDING_NAME, executionContextId: 10, payload: JSON.stringify({ reqId: 'r1', action: { type: 'setNote', note: 'before-nav' } }) }
    });
    assert.equal(store.getState().note, 'before-nav');

    client.sent.length = 0;
    client.emit({ method: 'Page.frameNavigated', params: { frame: { id: 'F1' } } });
    assert.equal(bridge.status().verifiedCount, 0);

    client.emit({
      method: 'Runtime.bindingCalled',
      params: { name: HOST_BINDING_NAME, executionContextId: 10, payload: JSON.stringify({ reqId: 'r2', action: { type: 'setNote', note: 'during-nav-blocked' } }) }
    });
    assert.equal(store.getState().note, 'before-nav');

    store.applyAction({ type: 'setNote', note: 'local-during-nav' });
    const pushesDuringNav = client.sent.filter(s => s.method === 'Runtime.evaluate' && String(s.params.expression).includes('__ptmodMemoReceive'));
    assert.equal(pushesDuringNav.length, 0);

    await sleep(130);
    assert.equal(bridge.status().verifiedCount, 1);
    const pushesAfterVerify = client.sent.filter(s => s.method === 'Runtime.evaluate' && String(s.params.expression).includes('__ptmodMemoReceive'));
    assert.ok(pushesAfterVerify.length >= 1);
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cleared or missing executionContextId fails closed and never skips context check', async () => {
  const client = createMockCdpClient();
  const { dir, store, bridge } = setupBridgeHarness({ client, reinjectDelayMs: 50 });
  try {
    await sleep(30);
    assert.equal(bridge.status().verifiedCount, 1);

    client.sent.length = 0;
    client.emit({ method: 'Runtime.executionContextsCleared', params: {} });
    assert.equal(bridge.status().verifiedCount, 0);

    for (const ctxId of [10, 99, undefined, null]) {
      client.emit({
        method: 'Runtime.bindingCalled',
        params: { name: HOST_BINDING_NAME, executionContextId: ctxId, payload: JSON.stringify({ reqId: 'bad', action: { type: 'setNote', note: 'leaked' } }) }
      });
    }
    assert.equal(store.getState().note, '');

    store.applyAction({ type: 'setNote', note: 'should-not-push' });
    const pushes = client.sent.filter(s => s.method === 'Runtime.evaluate' && String(s.params.expression).includes('__ptmodMemoReceive'));
    assert.equal(pushes.length, 0);
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('subframe and non-default execution contexts cannot hijack or invoke binding', async () => {
  const client = createMockCdpClient();
  const { dir, store, bridge } = setupBridgeHarness({ client, reinjectDelayMs: 50 });
  try {
    await sleep(30);
    assert.equal(bridge.status().verifiedCount, 1);

    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 22, auxData: { isDefault: true, frameId: 'IFRAME_2' } } } });
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 23, auxData: { isDefault: false, frameId: 'F1' } } } });

    for (const badCtx of [22, 23]) {
      client.emit({
        method: 'Runtime.bindingCalled',
        params: { name: HOST_BINDING_NAME, executionContextId: badCtx, payload: JSON.stringify({ reqId: 'sub', action: { type: 'setNote', note: 'from-subframe' } }) }
      });
    }
    assert.equal(store.getState().note, '');

    client.emit({
      method: 'Runtime.bindingCalled',
      params: { name: HOST_BINDING_NAME, executionContextId: 10, payload: JSON.stringify({ reqId: 'main', action: { type: 'setNote', note: 'from-main' } }) }
    });
    assert.equal(store.getState().note, 'from-main');
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mid-flight context destruction aborts trust and untrusted origin detaches socket', async () => {
  let injectCount = 0;
  let currentHref = 'http://127.0.0.1:5173/c/conv1';
  const client = createMockCdpClient({
    getHref: () => currentHref,
    onEvaluate: async (params, emit) => {
      if (params.expression.includes('__mockUiLoaded')) {
        injectCount += 1;
        if (injectCount === 2) {
          emit({ method: 'Runtime.executionContextDestroyed', params: { executionContextId: 11 } });
        }
        return { result: { value: true } };
      }
      return undefined;
    }
  });
  const { dir, bridge } = setupBridgeHarness({ client, reinjectDelayMs: 30 });
  try {
    await sleep(30);
    assert.equal(bridge.status().verifiedCount, 1);

    client.emit({ method: 'Runtime.executionContextsCleared', params: {} });
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 11, auxData: { isDefault: true, frameId: 'F1' } } } });
    await sleep(60);
    assert.equal(bridge.status().verifiedCount, 0);

    currentHref = 'https://evil.example/phish';
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 12, auxData: { isDefault: true, frameId: 'F1' } } } });
    await sleep(60);
    assert.equal(client.socket.closed, true);
    assert.equal(bridge.status().attachedCount, 0);
    assert.ok(client.sent.some(s => s.method === 'Runtime.removeBinding' && s.params.name === HOST_BINDING_NAME));
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
