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

export function isHubPageUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  let url;
  try { url = new URL(rawUrl); } catch { return false; }
  return isLoopbackHubUrl(url) && !AUTH_PATH_RE.test(url.pathname);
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

async function evalChecked(client, expression, { contextId, returnByValue = false } = {}) {
  try {
    const params = { expression, awaitPromise: false, silent: true, returnByValue };
    if (Number.isInteger(contextId)) params.contextId = contextId;
    const res = await client.send('Runtime.evaluate', params);
    if (res?.exceptionDetails) return { ok: false, error: res.exceptionDetails.text || 'Runtime exception' };
    return { ok: true, value: res?.result?.value };
  } catch (err) {
    return { ok: false, error: err?.message || 'Evaluate failed' };
  }
}

export function startCdpBridge({
  store,
  uiScriptPath,
  portFile,
  pollMs = 3000,
  onLog = () => {}
}) {
  const sessions = new Map();
  let stopped = false;
  let scanning = false;

  const pushState = (entry, state) => {
    if (!entry.client || !entry.accepting) return Promise.resolve({ ok: false });
    return evalChecked(
      entry.client,
      `globalThis.__ptmodMemoReceive&&globalThis.__ptmodMemoReceive(${JSON.stringify(state)})`,
      { contextId: entry.mainContextId }
    );
  };

  const detachEntry = async (entry, { disposeUi = true } = {}) => {
    entry.accepting = false;
    if (entry.reinjectTimer) { clearTimeout(entry.reinjectTimer); entry.reinjectTimer = null; }
    if (sessions.get(entry.id) === entry) sessions.delete(entry.id);
    if (!entry.client) return;
    const client = entry.client;
    entry.client = null;
    try { await client.send('Runtime.removeBinding', { name: HOST_BINDING_NAME }); } catch {}
    if (disposeUi) {
      await evalChecked(client, 'globalThis.__ptmodMemoRuntime?.dispose?.()', { contextId: entry.mainContextId });
    }
    try { client.socket.close(); } catch {}
  };

  const verifyOriginAndInject = async entry => {
    if (!entry.client || !entry.accepting || stopped) return false;
    const hrefRes = await evalChecked(entry.client, 'location.href', { contextId: entry.mainContextId, returnByValue: true });
    if (!hrefRes.ok || !isHubPageUrl(hrefRes.value)) {
      onLog(`origin check failed for target ${entry.id}, detaching`);
      await detachEntry(entry, { disposeUi: true });
      return false;
    }
    let source;
    try { source = readBoundedRegularFile(uiScriptPath, MAX_UI_SCRIPT_BYTES); } catch (err) {
      onLog(`failed to read UI script: ${err.message}`);
      return false;
    }
    const evalRes = await evalChecked(entry.client, source, { contextId: entry.mainContextId });
    if (!evalRes.ok) {
      onLog(`UI injection failed for target ${entry.id}: ${evalRes.error}`);
      return false;
    }
    await pushState(entry, store.getState());
    return true;
  };

  const attachTarget = async (target, port) => {
    if (stopped || sessions.has(target.id) || !isAllowedCdpWsUrl(target.webSocketDebuggerUrl, port)) return;
    const entry = { id: target.id, client: null, topFrameId: '', mainContextId: undefined, accepting: true, reinjectTimer: null };
    sessions.set(target.id, entry);
    let client = null;
    try {
      client = await connectCdp(target.webSocketDebuggerUrl);
      if (stopped || sessions.get(target.id) !== entry) { try { client.socket.close(); } catch {} return; }
      entry.client = client;
      client.socket.addEventListener('close', () => {
        if (entry.reinjectTimer) clearTimeout(entry.reinjectTimer);
        if (sessions.get(target.id) === entry) sessions.delete(target.id);
      });
      client.onEvent(event => {
        if (!entry.accepting || stopped) return;
        if (event.method === 'Runtime.executionContextCreated') {
          const ctx = event.params?.context;
          if (ctx?.auxData?.isDefault && (!entry.topFrameId || ctx.auxData.frameId === entry.topFrameId)) {
            entry.mainContextId = ctx.id;
          }
        } else if (event.method === 'Runtime.executionContextDestroyed') {
          if (event.params?.executionContextId === entry.mainContextId) entry.mainContextId = undefined;
        } else if (event.method === 'Runtime.executionContextsCleared') {
          entry.mainContextId = undefined;
        } else if (event.method === 'Runtime.bindingCalled' && event.params?.name === HOST_BINDING_NAME) {
          if (Number.isInteger(entry.mainContextId) && event.params.executionContextId !== entry.mainContextId) return;
          let msg;
          try { msg = JSON.parse(event.params.payload || '{}'); } catch { return; }
          const result = store.applyAction(msg.action);
          if (typeof msg.reqId === 'string' && msg.reqId && entry.client) {
            void evalChecked(
              entry.client,
              `globalThis.__ptmodMemoReply&&globalThis.__ptmodMemoReply(${JSON.stringify(msg.reqId)},${JSON.stringify(result)})`,
              { contextId: entry.mainContextId }
            );
          }
        } else if (
          event.method === 'Page.loadEventFired' ||
          (event.method === 'Page.frameNavigated' && !event.params?.frame?.parentId)
        ) {
          if (event.params?.frame?.id) entry.topFrameId = event.params.frame.id;
          if (entry.reinjectTimer) clearTimeout(entry.reinjectTimer);
          entry.reinjectTimer = setTimeout(() => { void verifyOriginAndInject(entry); }, 180);
          entry.reinjectTimer.unref?.();
        }
      });

      await client.send('Page.enable');
      const tree = await client.send('Page.getFrameTree');
      entry.topFrameId = tree?.frameTree?.frame?.id || '';
      await client.send('Runtime.enable');
      await client.send('Runtime.addBinding', { name: HOST_BINDING_NAME });
      const ok = await verifyOriginAndInject(entry);
      if (ok) onLog(`attached overview memo to target ${target.id}`);
    } catch {
      if (client) { try { client.socket.close(); } catch {} }
      if (sessions.get(target.id) === entry) sessions.delete(target.id);
    }
  };

  const scan = async () => {
    if (stopped || scanning) return;
    scanning = true;
    try {
      const port = readDebugPort(portFile);
      if (!port) return;
      const targets = await listHubTargets(port);
      for (const target of targets) {
        if (!sessions.has(target.id)) await attachTarget(target, port);
      }
    } catch {} finally {
      scanning = false;
    }
  };

  const unsubscribe = store.subscribe(state => {
    for (const entry of sessions.values()) {
      if (entry.client && entry.accepting) void pushState(entry, state);
    }
  });

  const timer = setInterval(() => { void scan(); }, pollMs);
  void scan();

  return {
    status: () => ({ attachedCount: sessions.size }),
    async stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      unsubscribe();
      const list = [...sessions.values()];
      await Promise.allSettled(list.map(entry => detachEntry(entry, { disposeUi: true })));
    }
  };
}
