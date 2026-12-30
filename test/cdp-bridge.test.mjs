import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HOST_BINDING_NAME,
  isAllowedCdpWsUrl,
  isHubPageUrl,
  isHubTarget,
  readDebugPort,
  startCdpBridge
} from '../lib/cdp-bridge.mjs';
import { createMemoStore } from '../lib/store.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

function createMockCdpClient({
  topFrameId = 'F1',
  initialContextId = 10,
  initialUniqueId = 'u_10',
  getHref = () => 'http://127.0.0.1:5173/c/conv1',
  getDraft = () => null,
  onEvaluate
} = {}) {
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
  return {
    socket,
    sent,
    emit,
    onEvent: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    async send(method, params = {}) {
      sent.push({ method, params });
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: topFrameId } } };
      if (method === 'Runtime.enable') {
        if (Number.isInteger(initialContextId)) {
          emit({
            method: 'Runtime.executionContextCreated',
            params: { context: { id: initialContextId, uniqueId: initialUniqueId, auxData: { isDefault: true, frameId: topFrameId } } }
          });
        }
        return {};
      }
      if (method === 'Runtime.evaluate') {
        if (onEvaluate) {
          const custom = await onEvaluate(params, emit);
          if (custom !== undefined) return custom;
        }
        if (params.expression === 'location.href') return { result: { value: getHref() } };
        if (String(params.expression).includes('getPendingNoteDraft')) return { result: { value: getDraft() } };
        return { result: { value: true } };
      }
      return {};
    }
  };
}

function setupHarness({ client, reinjectDelayMs = 60 } = {}) {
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

test('readDebugPort and URL/WS/origin validators enforce strict loopback boundaries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cdp-test-'));
  try {
    const validFile = join(dir, 'DevToolsActivePort');
    writeFileSync(validFile, '14722\n/devtools/browser/abc\n', 'utf8');
    assert.equal(readDebugPort(validFile), 14722);
    writeFileSync(validFile, '14722abc\n', 'utf8');
    assert.equal(readDebugPort(validFile), 0);
    writeFileSync(validFile, '1'.repeat(5000), 'utf8');
    assert.equal(readDebugPort(validFile), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(isAllowedCdpWsUrl('ws://127.0.0.1:14722/devtools/page/ABC_123', 14722), true);
  assert.equal(isAllowedCdpWsUrl('ws://127.0.0.1:9999/devtools/page/ABC', 14722), false);
  assert.equal(isAllowedCdpWsUrl('wss://127.0.0.1:14722/devtools/page/ABC', 14722), false);
  assert.equal(isHubPageUrl('http://127.0.0.1:5173/c/a', 'http://127.0.0.1:5173'), true);
  assert.equal(isHubPageUrl('http://127.0.0.1:8080/c/a', 'http://127.0.0.1:5173'), false);
  assert.equal(isHubPageUrl('http://127.0.0.1:5173/login', 'http://127.0.0.1:5173'), false);
  assert.equal(isHubTarget({
    type: 'page', title: 'App - Antigravity', url: 'http://127.0.0.1:5173/c/1',
    webSocketDebuggerUrl: 'ws://127.0.0.1:14722/devtools/page/P1'
  }, 14722), true);
});

test('slow navigation stays suspended past timer until completion; load and SPA nav suspend then re-verify', async () => {
  const client = createMockCdpClient();
  const { dir, store, bridge } = setupHarness({ client, reinjectDelayMs: 40 });
  try {
    await sleep(30);
    assert.equal(bridge.status().verifiedCount, 1);
    const initEval = client.sent.find(s => s.method === 'Runtime.evaluate' && s.params.expression === 'location.href');
    assert.equal(initEval?.params?.uniqueContextId, 'u_10');

    // Slow navigation: must remain suspended even past reinjectDelayMs until completion arrives
    for (const [startEv, finishEv] of [
      [{ method: 'Page.frameStartedNavigating', params: { frameId: 'F1', url: 'http://127.0.0.1:5173/c/conv2' } }, { method: 'Page.frameNavigated', params: { frame: { id: 'F1', url: 'http://127.0.0.1:5173/c/conv2' } } }],
      [{ method: 'Page.frameStartedLoading', params: { frameId: 'F1' } }, { method: 'Page.frameStoppedLoading', params: { frameId: 'F1' } }]
    ]) {
      client.sent.length = 0;
      const beforeNote = store.getState().note;
      client.emit(startEv);
      assert.equal(bridge.status().verifiedCount, 0);
      await sleep(90);
      assert.equal(bridge.status().verifiedCount, 0, `${startEv.method} must NOT resume before completion`);
      client.emit({
        method: 'Runtime.bindingCalled',
        params: { name: HOST_BINDING_NAME, executionContextId: 10, payload: JSON.stringify({ reqId: 'blk', action: { type: 'setNote', note: 'blocked' } }) }
      });
      assert.equal(store.getState().note, beforeNote);
      store.applyAction({ type: 'setNote', note: 'local-' + startEv.method });
      const leaked = client.sent.filter(s => s.method === 'Runtime.evaluate' && (
        String(s.params.expression).includes('__ptmodMemoReceive') || String(s.params.expression).includes('__ptmodMemoReply')
      ));
      assert.equal(leaked.length, 0);

      if (startEv.method === 'Page.frameStartedNavigating') {
        client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 10, uniqueId: 'u_10_nav', auxData: { isDefault: true, frameId: 'F1' } } } });
        await sleep(50);
        assert.equal(bridge.status().verifiedCount, 0, 'contextCreated must not clear navigationInFlight');
      }
      client.emit(finishEv);
      await sleep(75);
      assert.equal(bridge.status().verifiedCount, 1);
    }

    // Immediate completion events: navigatedWithinDocument and loadEventFired
    for (const ev of [
      { method: 'Page.navigatedWithinDocument', params: { frameId: 'F1', url: 'http://127.0.0.1:5173/c/conv3' } },
      { method: 'Page.loadEventFired', params: {} }
    ]) {
      client.sent.length = 0;
      client.emit(ev);
      assert.equal(bridge.status().verifiedCount, 0, `${ev.method} must suspend immediately`);
      store.applyAction({ type: 'setNote', note: 'during-' + ev.method });
      assert.equal(client.sent.filter(s => s.method === 'Runtime.evaluate' && String(s.params.expression).includes('__ptmodMemoReceive')).length, 0);
      await sleep(75);
      assert.equal(bridge.status().verifiedCount, 1);
    }

    // Positive path after recovery: trusted binding mutates store & gets reply, store change pushes state
    client.sent.length = 0;
    client.emit({
      method: 'Runtime.bindingCalled',
      params: { name: HOST_BINDING_NAME, executionContextId: 10, payload: JSON.stringify({ reqId: 'ok-after-nav', action: { type: 'setNote', note: 'after-nav-ok' } }) }
    });
    assert.equal(store.getState().note, 'after-nav-ok');
    assert.ok(client.sent.some(s => s.method === 'Runtime.evaluate' && s.params?.uniqueContextId === 'u_10_nav' && String(s.params.expression).includes('__ptmodMemoReply')));
    assert.ok(client.sent.some(s => s.method === 'Runtime.evaluate' && s.params?.uniqueContextId === 'u_10_nav' && String(s.params.expression).includes('__ptmodMemoReceive')));
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('navigating to another loopback port or SPA auth route detaches immediately', async () => {
  const c1 = createMockCdpClient();
  const h1 = setupHarness({ client: c1, reinjectDelayMs: 40 });
  try {
    await sleep(30);
    assert.equal(h1.bridge.status().verifiedCount, 1);
    c1.emit({ method: 'Page.frameNavigated', params: { frame: { id: 'F1', url: 'http://127.0.0.1:8080/other-app' } } });
    await sleep(25);
    assert.equal(c1.socket.closed, true);
    assert.equal(h1.bridge.status().attachedCount, 0);
  } finally {
    await h1.bridge.stop();
    rmSync(h1.dir, { recursive: true, force: true });
  }

  const c2 = createMockCdpClient();
  const h2 = setupHarness({ client: c2, reinjectDelayMs: 40 });
  try {
    await sleep(30);
    c2.emit({ method: 'Page.navigatedWithinDocument', params: { frameId: 'F1', url: 'http://127.0.0.1:5173/login' } });
    await sleep(25);
    assert.equal(c2.socket.closed, true);
    assert.equal(h2.bridge.status().attachedCount, 0);
  } finally {
    await h2.bridge.stop();
    rmSync(h2.dir, { recursive: true, force: true });
  }
});

test('missing contextId (while authorized and after clear), subframe, and frameId switch fail closed', async () => {
  const client = createMockCdpClient();
  const { dir, store, bridge } = setupHarness({ client, reinjectDelayMs: 40 });
  try {
    await sleep(30);
    assert.equal(bridge.status().verifiedCount, 1);
    client.sent.length = 0;

    // Positive baseline: valid main-frame binding succeeds and receives reply
    client.emit({
      method: 'Runtime.bindingCalled',
      params: { name: HOST_BINDING_NAME, executionContextId: 10, payload: JSON.stringify({ reqId: 'ok-main', action: { type: 'setNote', note: 'main-ok' } }) }
    });
    assert.equal(store.getState().note, 'main-ok');
    assert.ok(client.sent.some(s => s.method === 'Runtime.evaluate' && s.params?.uniqueContextId === 'u_10' && String(s.params.expression).includes('__ptmodMemoReply')));
    client.sent.length = 0;

    // Missing/non-integer executionContextId while already authorized
    for (const badId of [undefined, null, '10']) {
      client.emit({
        method: 'Runtime.bindingCalled',
        params: { name: HOST_BINDING_NAME, executionContextId: badId, payload: JSON.stringify({ reqId: 'bad', action: { type: 'setNote', note: 'bad' } }) }
      });
    }
    assert.equal(store.getState().note, 'main-ok');

    // Subframe & non-default world contexts cannot overwrite main or receive replies/pushes
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 22, uniqueId: 'u_22', auxData: { isDefault: true, frameId: 'IFRAME_2' } } } });
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 23, uniqueId: 'u_23', auxData: { isDefault: false, frameId: 'F1' } } } });
    for (const subId of [22, 23]) {
      client.emit({
        method: 'Runtime.bindingCalled',
        params: { name: HOST_BINDING_NAME, executionContextId: subId, payload: JSON.stringify({ reqId: 'sub', action: { type: 'setNote', note: 'sub' } }) }
      });
    }
    assert.equal(store.getState().note, 'main-ok');
    const sentToSub = client.sent.filter(s => s.params?.contextId === 22 || s.params?.contextId === 23 || s.params?.uniqueContextId === 'u_22' || s.params?.uniqueContextId === 'u_23');
    assert.equal(sentToSub.length, 0);

    // Standalone executionContextsCleared on an actively verified session must revoke trust
    assert.equal(bridge.status().verifiedCount, 1);
    client.emit({ method: 'Runtime.executionContextsCleared', params: {} });
    assert.equal(bridge.status().verifiedCount, 0);
    client.emit({
      method: 'Runtime.bindingCalled',
      params: { name: HOST_BINDING_NAME, executionContextId: 10, payload: JSON.stringify({ reqId: 'cleared', action: { type: 'setNote', note: 'leaked' } }) }
    });
    assert.equal(store.getState().note, 'main-ok');

    // Context without uniqueId must be rejected when suspended AND revoke active trust when verified
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 15, uniqueId: '', auxData: { isDefault: true, frameId: 'F1' } } } });
    await sleep(50);
    assert.equal(bridge.status().verifiedCount, 0);

    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 16, uniqueId: 'u_16', auxData: { isDefault: true, frameId: 'F1' } } } });
    await sleep(50);
    assert.equal(bridge.status().verifiedCount, 1);
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 17, uniqueId: '', auxData: { isDefault: true, frameId: 'F1' } } } });
    assert.equal(bridge.status().verifiedCount, 0);

    // Re-authorize with valid uniqueId, then verify changing topFrameId clears stale mainContextId
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 18, uniqueId: 'u_18', auxData: { isDefault: true, frameId: 'F1' } } } });
    await sleep(50);
    assert.equal(bridge.status().verifiedCount, 1);
    client.emit({ method: 'Page.frameNavigated', params: { frame: { id: 'F2', url: 'http://127.0.0.1:5173/c/conv2' } } });
    await sleep(70);
    assert.equal(bridge.status().verifiedCount, 0);
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mid-flight destroy aborts with zero pushes, post-inject origin mismatch detaches, and clean stop flushes draft', async () => {
  let injectCount = 0;
  let hrefCallsAfterInject3 = 0;
  let pendingDraft = 'unsaved-draft-before-stop';
  const client = createMockCdpClient({
    getDraft: () => pendingDraft,
    onEvaluate: async (params, emit) => {
      if (String(params.expression).includes('__mockUiLoaded')) {
        injectCount += 1;
        if (injectCount === 2) {
          emit({ method: 'Runtime.executionContextDestroyed', params: { executionContextId: 11, executionContextUniqueId: 'u_11' } });
        }
        return { result: { value: true } };
      }
      if (params.expression === 'location.href' && injectCount === 3) {
        hrefCallsAfterInject3 += 1;
        return { result: { value: 'http://127.0.0.1:9999/hijacked' } };
      }
      return undefined;
    }
  });
  const { dir, store, bridge } = setupHarness({ client, reinjectDelayMs: 30 });
  try {
    await sleep(30);
    assert.equal(bridge.status().verifiedCount, 1);

    // Clean stop flushes draft ONLY on stop (rev 0 -> 1); mid-stop clear aborts draft write (rev stays 0)
    let draftForStop = null;
    const cDraft = createMockCdpClient({ getDraft: () => draftForStop });
    const hDraft = setupHarness({ client: cDraft, reinjectDelayMs: 30 });
    await sleep(30);
    assert.equal(hDraft.bridge.status().verifiedCount, 1);
    assert.equal(hDraft.store.getState().rev, 0);
    draftForStop = 'saved-on-stop';
    await hDraft.bridge.stop();
    assert.equal(hDraft.store.getState().rev, 1);
    assert.equal(hDraft.store.getState().note, 'saved-on-stop');
    rmSync(hDraft.dir, { recursive: true, force: true });

    let raceDraft = null;
    const cRace = createMockCdpClient({
      onEvaluate: async (params, emit) => {
        if (String(params.expression).includes('getPendingNoteDraft')) {
          if (raceDraft !== null) emit({ method: 'Runtime.executionContextsCleared', params: {} });
          return { result: { value: raceDraft } };
        }
        return undefined;
      }
    });
    const hRace = setupHarness({ client: cRace, reinjectDelayMs: 30 });
    await sleep(30);
    assert.equal(hRace.bridge.status().verifiedCount, 1);
    assert.equal(hRace.store.getState().rev, 0);
    raceDraft = 'must-not-write-after-clear';
    await hRace.bridge.stop();
    assert.equal(hRace.store.getState().rev, 0);
    assert.equal(hRace.store.getState().note, '');
    rmSync(hRace.dir, { recursive: true, force: true });

    // Trigger 2nd injection that gets destroyed mid-flight; assert zero pushes to u_11
    pendingDraft = null;
    client.sent.length = 0;
    client.emit({ method: 'Runtime.executionContextsCleared', params: {} });
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 11, uniqueId: 'u_11', auxData: { isDefault: true, frameId: 'F1' } } } });
    await sleep(50);
    assert.equal(injectCount, 2);
    assert.equal(bridge.status().verifiedCount, 0);
    const pushesToDead = client.sent.filter(s => s.method === 'Runtime.evaluate' && String(s.params.expression).includes('__ptmodMemoReceive'));
    assert.equal(pushesToDead.length, 0);

    // Trigger 3rd injection where hrefAfter fails origin check -> must detach
    client.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 12, uniqueId: 'u_12', auxData: { isDefault: true, frameId: 'F1' } } } });
    await sleep(50);
    assert.equal(injectCount, 3);
    assert.equal(hrefCallsAfterInject3, 1);
    assert.equal(client.socket.closed, true);
    assert.equal(bridge.status().attachedCount, 0);
    assert.ok(client.sent.some(s => s.method === 'Runtime.removeBinding' && s.params.name === HOST_BINDING_NAME));
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pinned origin persists across disconnect and blocks re-attaching same target on a different port', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-pin-reg-'));
  const store = createMemoStore({ filePath: join(dir, 'memo.json') });
  const uiScriptPath = join(dir, 'ui.js');
  writeFileSync(uiScriptPath, 'globalThis.__mockUiLoaded = true;', 'utf8');
  let targetUrl = 'http://127.0.0.1:5173/c/conv1';
  let connects = 0;
  let listCalls = 0;
  let activeClient = null;
  const bridge = startCdpBridge({
    store,
    uiScriptPath,
    pollMs: 40,
    reinjectDelayMs: 30,
    readPortFn: () => 14722,
    listTargetsFn: async () => {
      listCalls += 1;
      return [{
        id: 'T_PIN',
        type: 'page',
        title: 'Work - Antigravity',
        url: targetUrl,
        webSocketDebuggerUrl: 'ws://127.0.0.1:14722/devtools/page/T_PIN'
      }];
    },
    connectCdpFn: async () => {
      connects += 1;
      activeClient = createMockCdpClient({ getHref: () => targetUrl });
      return activeClient;
    }
  });
  try {
    await sleep(30);
    assert.equal(connects, 1);
    assert.equal(bridge.status().verifiedCount, 1);
    targetUrl = 'http://127.0.0.1:8080/c/spoofed';
    activeClient.socket.close();
    await sleep(95);
    assert.ok(listCalls >= 2, 'poll scan must re-run after disconnect');
    assert.equal(connects, 1);
    assert.equal(bridge.status().attachedCount, 0);
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('update.* binding actions reject untrusted contexts and drop replies after mid-flight context reset', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-upd-cdp-'));
  const store = createMemoStore({ filePath: join(dir, 'memo.json') });
  const uiScriptPath = join(dir, 'ui.js');
  writeFileSync(uiScriptPath, 'globalThis.__mockUiLoaded = true;', 'utf8');
  const client = createMockCdpClient({ getHref: () => 'http://127.0.0.1:5173/c/conv1' });
  const calls = [];
  let releasePending = null;
  const mockUpdater = {
    getStatus: () => ({ rev: 1, currentVersion: '1.1.0', updateAvailable: false, autoCheck: true, phase: 'idle', busy: false }),
    subscribe: () => () => {},
    async handleAction(action) {
      calls.push(action);
      if (action.type === 'update.check') {
        await new Promise(r => { releasePending = r; });
      }
      return { ok: true, status: { rev: 2, currentVersion: '1.1.0', phase: 'idle', busy: false } };
    }
  };
  const bridge = startCdpBridge({
    store,
    updater: mockUpdater,
    uiScriptPath,
    pollMs: 1000,
    reinjectDelayMs: 40,
    readPortFn: () => 14722,
    listTargetsFn: async () => [{
      id: 'T_UPD',
      type: 'page',
      title: 'Work - Antigravity',
      url: 'http://127.0.0.1:5173/c/conv1',
      webSocketDebuggerUrl: 'ws://127.0.0.1:14722/devtools/page/T_UPD'
    }],
    connectCdpFn: async () => client
  });
  try {
    await sleep(40);
    assert.equal(bridge.status().verifiedCount, 1);

    // 1. Untrusted executionContextId must be ignored
    client.emit({
      method: 'Runtime.bindingCalled',
      params: { name: HOST_BINDING_NAME, executionContextId: 999, payload: JSON.stringify({ reqId: 'bad', action: { type: 'update.apply' } }) }
    });
    await sleep(20);
    assert.equal(calls.length, 0);

    // 2. Trusted context invoking async update.check whose context is cleared mid-flight must NOT receive stale reply
    client.sent.length = 0;
    client.emit({
      method: 'Runtime.bindingCalled',
      params: { name: HOST_BINDING_NAME, executionContextId: 10, payload: JSON.stringify({ reqId: 'mid', action: { type: 'update.check' } }) }
    });
    await sleep(20);
    assert.equal(calls.length, 1);
    client.emit({ method: 'Runtime.executionContextsCleared', params: {} });
    releasePending?.();
    await sleep(30);
    const staleReplies = client.sent.filter(s => s.method === 'Runtime.evaluate' && String(s.params.expression).includes('"mid"'));
    assert.equal(staleReplies.length, 0);
  } finally {
    await bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
