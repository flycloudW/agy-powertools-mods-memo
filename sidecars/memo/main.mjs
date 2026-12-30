import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createMemoStore } from '../../lib/store.mjs';
import { startCdpBridge } from '../../lib/cdp-bridge.mjs';
import { createUpdater } from '../../lib/updater.mjs';

if (typeof globalThis.WebSocket !== 'function' || typeof globalThis.fetch !== 'function') {
  console.error('[ptmod-memo] Requires Node.js >= 22.4 with built-in WebSocket and fetch.');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(here, '..', '..');
const uiScriptPath = join(pluginRoot, 'lib', 'overview-ui.js');

const log = msg => console.log(`[ptmod-memo] ${msg}`);
const store = createMemoStore({ watch: true, onLog: log });

let exiting = false;
let bridge = null;
let updater = null;

const shutdown = async ({ disposeUi = true } = {}) => {
  if (exiting) return;
  exiting = true;
  try {
    updater?.stop();
    if (bridge) await bridge.stop({ disposeUi });
  } finally {
    store.close();
    process.exit(0);
  }
};

updater = createUpdater({
  pluginRoot,
  onApplied: ({ toVersion }) => {
    log(`hot-update v${toVersion} staged; restarting sidecar for live reload`);
    setTimeout(() => { void shutdown({ disposeUi: false }); }, 350);
  },
  onLog: log
});

bridge = startCdpBridge({
  store,
  updater,
  uiScriptPath,
  onLog: log
});

updater.start();

process.on('SIGINT', () => { void shutdown({ disposeUi: true }); });
process.on('SIGTERM', () => { void shutdown({ disposeUi: true }); });
process.on('disconnect', () => { void shutdown({ disposeUi: true }); });
