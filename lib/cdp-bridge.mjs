import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const HOST_BINDING_NAME = '__ptmodMemoHost';
const MAX_PORT_FILE_BYTES = 4096;
const MAX_UI_SCRIPT_BYTES = 256 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const CDP_PAGE_PATH_RE = /^\/devtools\/page\/[A-Za-z0-9_-]{1,128}$/;
const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/;
const AUTH_PATH_RE = /^\/(?:onboarding|login|signin|welcome)(?:\/|$)/;

export function resolveAntigravityUserDataDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (env.ANTIGRAVITY_USER_DATA_DIR) return env.ANTIGRAVITY_USER_DATA_DIR;
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Antigravity');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Antigravity');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Antigravity');
}

export function resolveDevToolsPortFile(options = {}) {
  const env = options.env || process.env;
  return options.portFile
    || env.ANTIGRAVITY_CDP_PORT_FILE
    || env.AGY_BROWSER_ACTIVE_PORT_FILE
    || join(resolveAntigravityUserDataDir(options), 'DevToolsActivePort');
}

function readBoundedRegularFile(filePath, maxBytes) {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile() || st.size > maxBytes) {
    throw new Error(`Unsafe or oversized file: ${filePath}`);
  }
  return readFileSync(filePath, 'utf8');
}

export function readDebugPort(portFile = resolveDevToolsPortFile()) {
  try {
    const firstLine = readBoundedRegularFile(portFile, MAX_PORT_FILE_BYTES).split(/\r?\n/, 1)[0]?.trim() || '';
    if (!/^\d{1,5}$/.test(firstLine)) return 0;
    const port = Number.parseInt(firstLine, 10);
    return port > 0 && port <= 65535 ? port : 0;
  } catch {
    return 0;
  }
}

export function isLoopbackHubUrl(url) {
  return Boolean(
    url &&
    !url.username &&
    !url.password &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && Number(url.port) > 0))
  );
}

export function isHubPageUrl(rawUrl, expectedOrigin = '') {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  let url;
  try { url = new URL(rawUrl); } catch { return false; }
  if (!isLoopbackHubUrl(url) || AUTH_PATH_RE.test(url.pathname)) return false;
  if (expectedOrigin && url.origin !== expectedOrigin) return false;
  return true;
}

export function isAllowedCdpWsUrl(wsUrl, expectedPort) {
  if (typeof wsUrl !== 'string' || !Number.isInteger(expectedPort) || expectedPort < 1 || expectedPort > 65535) {
    return false;
  }
  let url;
  try { url = new URL(wsUrl); } catch { return false; }
  return (
    url.protocol === 'ws:' &&
    !url.username &&
    !url.password &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    Number(url.port) === expectedPort &&
    CDP_PAGE_PATH_RE.test(url.pathname) &&
    !url.search &&
    !url.hash
  );
}

export function isHubTarget(target, expectedPort) {
  if (target?.type !== 'page') return false;
  if (expectedPort && !isAllowedCdpWsUrl(target.webSocketDebuggerUrl, expectedPort)) return false;
  if (!isHubPageUrl(target.url)) return false;
  const url = new URL(target.url);
  return HUB_TITLE_RE.test(target.title || '') || HUB_PATH_RE.test(url.pathname);
}

export function isTrustedExecutionContext(entry, contextId) {
  return Boolean(
    entry &&
    entry.active &&
    !entry.navigationInFlight &&
    entry.topFrameId &&
    entry.expectedOrigin &&
    Number.isInteger(entry.mainContextId) &&
    typeof entry.mainContextUniqueId === 'string' &&
    entry.mainContextUniqueId.length > 0 &&
    Number.isInteger(entry.verifiedContextId) &&
    entry.verifiedContextId === entry.mainContextId &&
    entry.verifiedFrameId === entry.topFrameId &&
    entry.verifiedUniqueId === entry.mainContextUniqueId &&
    Number.isInteger(contextId) &&
    contextId === entry.verifiedContextId
  );
}

export async function listHubTargets(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return [];
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
    redirect: 'error',
    signal: AbortSignal.timeout(3000)
  });
  if (!res.ok) return [];
  const list = await res.json();
  return Array.isArray(list) ? list.filter(t => isHubTarget(t, port)) : [];
}

export function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    const listeners = new Set();
    let seq = 0;
    const openTimer = setTimeout(() => { socket.close(); reject(new Error('CDP open timeout')); }, 4000);
    const cleanup = reason => {
      for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error(reason)); }
      pending.clear();
    };
    socket.addEventListener('error', () => { clearTimeout(openTimer); reject(new Error('CDP error')); });
    socket.addEventListener('close', () => cleanup('CDP closed'));
    socket.addEventListener('message', event => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      const item = pending.get(msg.id);
      if (item) {
        clearTimeout(item.timer);
        pending.delete(msg.id);
        if (msg.error) item.reject(new Error(msg.error.message || 'CDP error'));
        else item.resolve(msg.result);
      } else {
        for (const fn of listeners) { try { fn(msg); } catch {} }
      }
    });
    socket.addEventListener('open', () => {
      clearTimeout(openTimer);
      resolve({
        socket,
        onEvent: fn => { listeners.add(fn); return () => listeners.delete(fn); },
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP closed'));
          return new Promise((res, rej) => {
            const id = ++seq;
            const timer = setTimeout(() => { pending.delete(id); rej(new Error(`${method} timeout`)); }, 6000);
            pending.set(id, { resolve: res, reject: rej, timer });
            socket.send(JSON.stringify({ id, method, params }));
          });
        }
      });
    });
  });
}

async function evalChecked(client, expression, { uniqueContextId = '', returnByValue = false } = {}) {
  if (typeof uniqueContextId !== 'string' || !uniqueContextId) {
    return { ok: false, error: 'Missing unique execution context' };
  }
  try {
    const res = await client.send('Runtime.evaluate', {
      expression,
      uniqueContextId,
      awaitPromise: false,
      silent: true,
      returnByValue
    });
    if (res?.exceptionDetails) return { ok: false, error: res.exceptionDetails.text || 'Runtime exception' };
    return { ok: true, value: res?.result?.value };
  } catch (err) {
    return { ok: false, error: err?.message || 'Evaluate failed' };
  }
}

export function startCdpBridge({
  store,
  updater = null,
  uiScriptPath,
  portFile,
  pollMs = 3000,
  reinjectDelayMs = 180,
  connectCdpFn = connectCdp,
  listTargetsFn = listHubTargets,
  readPortFn = readDebugPort,
  onLog = () => {}
}) {
  const sessions = new Map();
  const pinnedOrigins = new Map();
  let stopped = false;
  let scanning = false;

  const suspendEntry = (entry, { clearMainContext = false } = {}) => {
    entry.verifiedContextId = null;
    entry.verifiedFrameId = '';
    entry.verifiedUniqueId = '';
    entry.verifyGeneration += 1;
    if (clearMainContext) {
      entry.mainContextId = null;
      entry.mainContextUniqueId = '';
    }
  };

  const ctxTarget = entry => ({
    contextId: entry.verifiedContextId,
    uniqueContextId: entry.verifiedUniqueId
  });

  const pushState = (entry, state) => {
    if (!entry.client || !isTrustedExecutionContext(entry, entry.verifiedContextId)) {
      return Promise.resolve({ ok: false, error: 'Untrusted execution context' });
    }
    return evalChecked(
      entry.client,
      `globalThis.__ptmodMemoReceive&&globalThis.__ptmodMemoReceive(${JSON.stringify(state)})`,
      ctxTarget(entry)
    );
  };

  const pushUpdateStatus = (entry, status) => {
    if (!entry.client || !status || !isTrustedExecutionContext(entry, entry.verifiedContextId)) {
      return Promise.resolve({ ok: false, error: 'Untrusted execution context' });
    }
    return evalChecked(
      entry.client,
      `globalThis.__ptmodMemoUpdate&&globalThis.__ptmodMemoUpdate(${JSON.stringify(status)})`,
      ctxTarget(entry)
    );
  };

  const detachEntry = async (entry, { disposeUi = true, flushTrustedDraft = false } = {}) => {
    const wasTrusted = Boolean(entry.client && isTrustedExecutionContext(entry, entry.verifiedContextId));
    const snapshotGen = entry.verifyGeneration;
    const snapshotCtxId = entry.verifiedContextId;
    const snapshotUniqueId = entry.verifiedUniqueId;
    const targetCtx = wasTrusted
      ? ctxTarget(entry)
      : { contextId: entry.mainContextId, uniqueContextId: entry.mainContextUniqueId };
    if (flushTrustedDraft && wasTrusted) {
      const draftRes = await evalChecked(
        entry.client,
        'globalThis.__ptmodMemoRuntime?.getPendingNoteDraft?.() ?? null',
        { ...targetCtx, returnByValue: true }
      );
      if (
        draftRes.ok &&
        typeof draftRes.value === 'string' &&
        entry.verifyGeneration === snapshotGen &&
        entry.verifiedUniqueId === snapshotUniqueId &&
        isTrustedExecutionContext(entry, snapshotCtxId)
      ) {
        store.applyAction({ type: 'setNote', note: draftRes.value });
      }
    }
    entry.active = false;
    entry.navigationInFlight = false;
    suspendEntry(entry, { clearMainContext: true });
    if (entry.reinjectTimer) { clearTimeout(entry.reinjectTimer); entry.reinjectTimer = null; }
    if (sessions.get(entry.id) === entry) sessions.delete(entry.id);
    if (!entry.client) return;
    const client = entry.client;
    entry.client = null;
    try { await client.send('Runtime.removeBinding', { name: HOST_BINDING_NAME }); } catch {}
    if (disposeUi && targetCtx.uniqueContextId) {
      await evalChecked(client, 'globalThis.__ptmodMemoRuntime?.dispose?.()', targetCtx);
    }
    try { client.socket.close(); } catch {}
  };

  const scheduleVerify = (entry, delayMs = reinjectDelayMs) => {
    if (!entry.active || stopped) return;
    if (entry.reinjectTimer) clearTimeout(entry.reinjectTimer);
    entry.reinjectTimer = setTimeout(() => {
      entry.reinjectTimer = null;
      void verifyOriginAndInject(entry);
    }, delayMs);
    entry.reinjectTimer.unref?.();
  };

  const isSamePendingContext = (entry, gen, frameId, ctxId, uniqueId) => Boolean(
    entry.active &&
    !entry.navigationInFlight &&
    !stopped &&
    entry.client &&
    entry.verifyGeneration === gen &&
    entry.topFrameId === frameId &&
    entry.mainContextId === ctxId &&
    entry.mainContextUniqueId === uniqueId &&
    typeof uniqueId === 'string' &&
    uniqueId.length > 0
  );

  const verifyOriginAndInject = async entry => {
    if (entry.reinjectTimer) { clearTimeout(entry.reinjectTimer); entry.reinjectTimer = null; }
    if (!entry.active || !entry.client || !entry.bindingReady || entry.navigationInFlight || stopped) return false;
    const frameId = entry.topFrameId;
    const ctxId = entry.mainContextId;
    const uniqueId = entry.mainContextUniqueId;
    if (!frameId || !entry.expectedOrigin || !Number.isInteger(ctxId) || !uniqueId) {
      suspendEntry(entry, { clearMainContext: false });
      return false;
    }
    const gen = ++entry.verifyGeneration;
    entry.verifiedContextId = null;
    entry.verifiedFrameId = '';
    entry.verifiedUniqueId = '';
    const evalCtx = { contextId: ctxId, uniqueContextId: uniqueId };

    const hrefBefore = await evalChecked(entry.client, 'location.href', { ...evalCtx, returnByValue: true });
    if (!isSamePendingContext(entry, gen, frameId, ctxId, uniqueId)) return false;
    if (!hrefBefore.ok || !isHubPageUrl(hrefBefore.value, entry.expectedOrigin)) {
      onLog(`origin check failed for target ${entry.id}, detaching`);
      await detachEntry(entry, { disposeUi: true });
      return false;
    }

    const draftRes = await evalChecked(
      entry.client,
      'globalThis.__ptmodMemoRuntime?.getPendingNoteDraft?.() ?? null',
      { ...evalCtx, returnByValue: true }
    );
    if (!isSamePendingContext(entry, gen, frameId, ctxId, uniqueId)) return false;
    const pendingDraft = draftRes.ok && typeof draftRes.value === 'string' ? draftRes.value : null;

    let source;
    try { source = readBoundedRegularFile(uiScriptPath, MAX_UI_SCRIPT_BYTES); } catch (err) {
      onLog(`failed to read UI script: ${err.message}`);
      return false;
    }
    if (!isSamePendingContext(entry, gen, frameId, ctxId, uniqueId)) return false;

    const evalRes = await evalChecked(entry.client, source, evalCtx);
    if (!isSamePendingContext(entry, gen, frameId, ctxId, uniqueId)) return false;
    if (!evalRes.ok) {
      onLog(`UI injection failed for target ${entry.id}: ${evalRes.error}`);
      return false;
    }

    const hrefAfter = await evalChecked(entry.client, 'location.href', { ...evalCtx, returnByValue: true });
    if (!isSamePendingContext(entry, gen, frameId, ctxId, uniqueId)) return false;
    if (!hrefAfter.ok || !isHubPageUrl(hrefAfter.value, entry.expectedOrigin)) {
      onLog(`post-inject origin check failed for target ${entry.id}, detaching`);
      await detachEntry(entry, { disposeUi: true });
      return false;
    }

    if (pendingDraft !== null) {
      store.applyAction({ type: 'setNote', note: pendingDraft });
      if (!isSamePendingContext(entry, gen, frameId, ctxId, uniqueId)) return false;
    }

    entry.verifiedContextId = ctxId;
    entry.verifiedFrameId = frameId;
    entry.verifiedUniqueId = uniqueId;
    await pushState(entry, store.getState());
    if (updater?.getStatus && isTrustedExecutionContext(entry, ctxId)) {
      await pushUpdateStatus(entry, updater.getStatus());
    }
    return true;
  };

  const attachTarget = async (target, port) => {
    if (stopped || sessions.has(target.id) || !isAllowedCdpWsUrl(target.webSocketDebuggerUrl, port)) return;
    let targetOrigin = '';
    try { targetOrigin = new URL(target.url).origin; } catch { return; }
    if (!targetOrigin) return;
    const pinned = pinnedOrigins.get(target.id);
    if (pinned && pinned !== targetOrigin) return;
    const expectedOrigin = pinned || targetOrigin;
    pinnedOrigins.set(target.id, expectedOrigin);

    const entry = {
      id: target.id,
      client: null,
      expectedOrigin,
      topFrameId: '',
      mainContextId: null,
      mainContextUniqueId: '',
      verifiedContextId: null,
      verifiedFrameId: '',
      verifiedUniqueId: '',
      verifyGeneration: 0,
      bindingReady: false,
      navigationInFlight: false,
      active: true,
      reinjectTimer: null
    };
    sessions.set(target.id, entry);
    let client = null;
    try {
      client = await connectCdpFn(target.webSocketDebuggerUrl);
      if (stopped || sessions.get(target.id) !== entry) { try { client.socket.close(); } catch {} return; }
      entry.client = client;
      client.socket.addEventListener('close', () => {
        entry.active = false;
        suspendEntry(entry, { clearMainContext: true });
        if (entry.reinjectTimer) { clearTimeout(entry.reinjectTimer); entry.reinjectTimer = null; }
        if (sessions.get(target.id) === entry) sessions.delete(target.id);
      });
      client.onEvent(event => {
        if (!entry.active) return;
        if (event.method === 'Runtime.executionContextCreated') {
          const ctx = event.params?.context;
          if (
            ctx?.auxData?.isDefault === true &&
            entry.topFrameId &&
            ctx.auxData.frameId === entry.topFrameId
          ) {
            if (!Number.isInteger(ctx.id) || typeof ctx.uniqueId !== 'string' || !ctx.uniqueId) {
              suspendEntry(entry, { clearMainContext: true });
              return;
            }
            if (entry.mainContextId !== ctx.id || entry.mainContextUniqueId !== ctx.uniqueId) {
              suspendEntry(entry, { clearMainContext: false });
              entry.mainContextId = ctx.id;
              entry.mainContextUniqueId = ctx.uniqueId;
              if (entry.bindingReady && !entry.navigationInFlight && !stopped) scheduleVerify(entry, 0);
            }
          }
        } else if (event.method === 'Runtime.executionContextDestroyed') {
          const deadId = event.params?.executionContextId;
          const deadUnique = event.params?.executionContextUniqueId;
          if (
            deadId === entry.mainContextId ||
            deadId === entry.verifiedContextId ||
            (deadUnique && (deadUnique === entry.mainContextUniqueId || deadUnique === entry.verifiedUniqueId))
          ) {
            suspendEntry(entry, { clearMainContext: true });
          }
        } else if (event.method === 'Runtime.executionContextsCleared') {
          suspendEntry(entry, { clearMainContext: true });
        } else if (event.method === 'Runtime.bindingCalled' && event.params?.name === HOST_BINDING_NAME) {
          if (stopped) return;
          const ctxId = event.params.executionContextId;
          if (!isTrustedExecutionContext(entry, ctxId)) return;
          const snapshotUniqueId = entry.verifiedUniqueId;
          let msg;
          try { msg = JSON.parse(event.params.payload || '{}'); } catch { return; }
          const replyIfTrusted = result => {
            if (
              typeof msg.reqId === 'string' &&
              msg.reqId &&
              entry.client &&
              !stopped &&
              entry.verifiedUniqueId === snapshotUniqueId &&
              isTrustedExecutionContext(entry, ctxId)
            ) {
              void evalChecked(
                entry.client,
                `globalThis.__ptmodMemoReply&&globalThis.__ptmodMemoReply(${JSON.stringify(msg.reqId)},${JSON.stringify(result)})`,
                ctxTarget(entry)
              );
            }
          };
          if (typeof msg.action?.type === 'string' && msg.action.type.startsWith('update.')) {
            if (!updater?.handleAction) {
              replyIfTrusted({ ok: false, code: 'updater-disabled', error: '更新服务未启用' });
              return;
            }
            void Promise.resolve(updater.handleAction(msg.action))
              .then(replyIfTrusted)
              .catch(err => replyIfTrusted({ ok: false, code: 'update-failed', error: err?.message || '更新操作失败' }));
            return;
          }
          const result = store.applyAction(msg.action);
          replyIfTrusted(result);
        } else if (
          (event.method === 'Page.frameStartedNavigating' || event.method === 'Page.frameStartedLoading') &&
          event.params?.frameId === entry.topFrameId
        ) {
          entry.navigationInFlight = true;
          suspendEntry(entry, { clearMainContext: false });
          if (entry.reinjectTimer) { clearTimeout(entry.reinjectTimer); entry.reinjectTimer = null; }
          if (typeof event.params?.url === 'string' && event.params.url && !isHubPageUrl(event.params.url, entry.expectedOrigin)) {
            if (!stopped) void detachEntry(entry, { disposeUi: true });
          }
        } else if (
          event.method === 'Page.frameStoppedLoading' &&
          event.params?.frameId === entry.topFrameId
        ) {
          entry.navigationInFlight = false;
          suspendEntry(entry, { clearMainContext: false });
          if (!stopped) scheduleVerify(entry, reinjectDelayMs);
        } else if (
          event.method === 'Page.navigatedWithinDocument' &&
          event.params?.frameId === entry.topFrameId
        ) {
          entry.navigationInFlight = false;
          suspendEntry(entry, { clearMainContext: false });
          if (typeof event.params?.url === 'string' && event.params.url && !isHubPageUrl(event.params.url, entry.expectedOrigin)) {
            if (!stopped) void detachEntry(entry, { disposeUi: true });
            return;
          }
          if (!stopped) scheduleVerify(entry, reinjectDelayMs);
        } else if (event.method === 'Page.frameNavigated' && !event.params?.frame?.parentId) {
          const nextFrameId = event.params?.frame?.id || '';
          const frameChanged = Boolean(nextFrameId && entry.topFrameId && nextFrameId !== entry.topFrameId);
          if (nextFrameId) entry.topFrameId = nextFrameId;
          entry.navigationInFlight = false;
          suspendEntry(entry, { clearMainContext: frameChanged });
          if (typeof event.params?.frame?.url === 'string' && event.params.frame.url && !isHubPageUrl(event.params.frame.url, entry.expectedOrigin)) {
            if (!stopped) void detachEntry(entry, { disposeUi: true });
            return;
          }
          if (!stopped) scheduleVerify(entry, reinjectDelayMs);
        } else if (event.method === 'Page.loadEventFired') {
          entry.navigationInFlight = false;
          suspendEntry(entry, { clearMainContext: false });
          if (!stopped) scheduleVerify(entry, reinjectDelayMs);
        }
      });

      await client.send('Page.enable');
      const tree = await client.send('Page.getFrameTree');
      entry.topFrameId = tree?.frameTree?.frame?.id || '';
      if (!entry.topFrameId) {
        await detachEntry(entry, { disposeUi: false });
        return;
      }
      await client.send('Runtime.enable');
      await client.send('Runtime.addBinding', { name: HOST_BINDING_NAME });
      entry.bindingReady = true;
      if (Number.isInteger(entry.mainContextId)) {
        const ok = await verifyOriginAndInject(entry);
        if (ok) onLog(`attached overview memo to target ${target.id}`);
      }
    } catch {
      if (client) { try { client.socket.close(); } catch {} }
      if (sessions.get(target.id) === entry) sessions.delete(target.id);
    }
  };

  const scan = async () => {
    if (stopped || scanning) return;
    scanning = true;
    try {
      const port = readPortFn(portFile);
      if (!port) return;
      const targets = await listTargetsFn(port);
      for (const target of targets) {
        if (!sessions.has(target.id)) await attachTarget(target, port);
      }
    } catch {} finally {
      scanning = false;
    }
  };

  const unsubscribe = store.subscribe(state => {
    for (const entry of sessions.values()) {
      if (entry.client && isTrustedExecutionContext(entry, entry.verifiedContextId)) {
        void pushState(entry, state);
      }
    }
  });

  const unsubscribeUpdater = updater?.subscribe
    ? updater.subscribe(status => {
        for (const entry of sessions.values()) {
          if (entry.client && isTrustedExecutionContext(entry, entry.verifiedContextId)) {
            void pushUpdateStatus(entry, status);
          }
        }
      })
    : () => {};

  const timer = setInterval(() => { void scan(); }, pollMs);
  void scan();

  return {
    status: () => ({
      attachedCount: sessions.size,
      verifiedCount: [...sessions.values()].filter(e => isTrustedExecutionContext(e, e.verifiedContextId)).length
    }),
    async stop({ disposeUi = true } = {}) {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      unsubscribe();
      unsubscribeUpdater();
      const list = [...sessions.values()];
      await Promise.allSettled(list.map(entry => detachEntry(entry, { disposeUi, flushTrustedDraft: true })));
      pinnedOrigins.clear();
    }
  };
}
