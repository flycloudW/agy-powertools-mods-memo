import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createMemoStore } from '../../lib/store.mjs';
import { startCdpBridge } from '../../lib/cdp-bridge.mjs';

if (typeof globalThis.WebSocket !== 'function' || typeof globalThis.fetch !== 'function') {
  console.error('[ptmod-memo] Requires Node.js >= 22.4 with built-in WebSocket and fetch.');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const uiScriptPath = join(here, '..', '..', 'lib', 'overview-ui.js');

const log = msg => console.log(`[ptmod-memo] ${msg}`);
const store = createMemoStore({ watch: true, onLog: log });
const bridge = startCdpBridge({
  store,
  uiScriptPath,
  onLog: log
});

let exiting = false;
const shutdown = async () => {
  if (exiting) return;
  exiting = true;
  try {
    await bridge.stop();
  } finally {
    store.close();
    process.exit(0);
  }
};

process.on('SIGINT', () => { void shutdown(); });
process.on('SIGTERM', () => { void shutdown(); });
process.on('disconnect', () => { void shutdown(); });
