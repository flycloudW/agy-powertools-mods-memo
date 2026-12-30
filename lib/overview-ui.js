(() => {
  const VERSION = '1.1.0';
  const PLUGIN_ID = 'agy-powertools-mods-memo';
  const ROOT_ATTR = 'data-ptmod-memo-root';
  const STYLE_ID = 'ptmod-memo-style';
  const HOST_BINDING = '__ptmodMemoHost';
  const MIN_H = 128;
  const MAX_H = 580;

  if (globalThis.__ptmodMemoRuntime?.dispose) {
    try { globalThis.__ptmodMemoRuntime.dispose(); } catch {}
  }

  const STYLE_CSS = `
[data-ptmod-memo-root="overview"]{display:block;width:100%;flex-shrink:0;box-sizing:border-box;padding:8px 8px 10px;font-family:inherit;color:var(--foreground,inherit);animation:ptmod-memo-in 140ms ease-out both}
@keyframes ptmod-memo-in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
@keyframes ptmod-memo-menu-in{from{opacity:0;transform:translateY(-3px) scale(.97)}to{opacity:1;transform:none}}
.ptmod-memo-card{display:flex;flex-direction:column;position:relative;background:var(--card,color-mix(in srgb,var(--background,transparent) 94%,var(--foreground,currentColor) 4%));border:1px solid var(--border,rgba(128,128,128,.16));border-radius:10px;box-sizing:border-box}
.ptmod-memo-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;user-select:none;flex-shrink:0}
.ptmod-memo-head-left{display:inline-flex;align-items:center;gap:5px;min-width:0;border:0;background:transparent;color:var(--foreground,inherit);padding:2px 0;cursor:pointer;font-size:12.5px;font-weight:var(--agy-fw-semibold,600);letter-spacing:.01em;line-height:1.2}
.ptmod-memo-head-left:hover{opacity:.85}
.ptmod-memo-chev{display:inline-flex;color:var(--muted-foreground,currentColor);opacity:.82;transition:transform 140ms ease;flex-shrink:0}
.ptmod-memo-card[data-collapsed="true"] .ptmod-memo-chev,.ptmod-memo-group[data-collapsed="true"] .ptmod-memo-gchev{transform:rotate(-90deg)}
.ptmod-memo-count{font-size:11px;font-weight:var(--agy-fw-normal,400);color:var(--muted-foreground,currentColor);font-variant-numeric:tabular-nums}
.ptmod-memo-count[hidden]{display:none}
.ptmod-memo-head-right{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}
.ptmod-memo-tabs{display:inline-flex;align-items:center;gap:1px;padding:2px;border-radius:7px;background:var(--muted,rgba(128,128,128,.08))}
.ptmod-memo-tab{border:0;background:transparent;color:var(--muted-foreground,currentColor);font-size:11px;font-weight:var(--agy-fw-medium,500);padding:2px 7px;border-radius:5px;cursor:pointer;line-height:1.35;white-space:nowrap;transition:background 120ms ease,color 120ms ease}
.ptmod-memo-tab:hover{color:var(--foreground,inherit)}
.ptmod-memo-tab[aria-selected="true"]{background:color-mix(in srgb,var(--foreground,currentColor) 10%,var(--card,transparent));color:var(--foreground,inherit)}
.ptmod-memo-add-wrap{position:relative;display:inline-flex;align-items:center}
.ptmod-memo-plus-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground,currentColor);cursor:pointer;padding:0;transition:background 120ms ease,color 120ms ease}
.ptmod-memo-plus-btn:hover,.ptmod-memo-plus-btn[aria-expanded="true"]{background:color-mix(in srgb,var(--foreground,currentColor) 10%,transparent);color:var(--foreground,inherit)}
.ptmod-memo-plus-btn[data-has-update="true"]::after{content:"";position:absolute;top:4px;right:4px;width:5px;height:5px;border-radius:50%;background:var(--primary,#2F71E3)}
.ptmod-memo-menu{position:absolute;top:calc(100% + 5px);right:0;z-index:50;min-width:166px;padding:4px;border-radius:9px;background:color-mix(in srgb,var(--card,#16161a) 96%,var(--foreground,#fff) 4%);border:1px solid color-mix(in srgb,var(--foreground,currentColor) 14%,transparent);box-shadow:0 10px 26px rgba(0,0,0,.32),0 1px 3px rgba(0,0,0,.16);display:flex;flex-direction:column;gap:2px;animation:ptmod-memo-menu-in 110ms ease-out both}
.ptmod-memo-menu[hidden]{display:none}
.ptmod-memo-menu-sep{height:1px;margin:2px 4px;background:var(--border,rgba(128,128,128,.16))}
.ptmod-memo-menu-item{display:flex;align-items:center;gap:7px;width:100%;border:0;border-radius:6px;background:transparent;color:color-mix(in srgb,var(--foreground,inherit) 90%,transparent);font-size:12px;font-weight:var(--agy-fw-medium,500);padding:6px 8px;cursor:pointer;text-align:left;white-space:nowrap;transition:background 100ms ease,color 100ms ease}
.ptmod-memo-menu-item:hover{background:color-mix(in srgb,var(--foreground,currentColor) 9%,transparent);color:var(--foreground,inherit)}
.ptmod-memo-menu-item svg{color:var(--muted-foreground,currentColor);flex-shrink:0}
.ptmod-memo-menu-item:hover svg{color:var(--primary,#2F71E3)}
.ptmod-memo-menu-meta{margin-left:auto;font-size:10.5px;color:var(--muted-foreground,currentColor);opacity:.82;font-variant-numeric:tabular-nums}
.ptmod-memo-body{display:flex;flex-direction:column;border-top:1px solid var(--border,rgba(128,128,128,.14));padding:6px 9px 4px;box-sizing:border-box;overflow:hidden}
.ptmod-memo-body[hidden]{display:none}
.ptmod-memo-banner{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 7px;margin-bottom:5px;border-radius:6px;font-size:11px;line-height:1.35;color:var(--error,#ef4444);background:color-mix(in srgb,var(--error,#ef4444) 11%,transparent);flex-shrink:0}
.ptmod-memo-banner[hidden]{display:none}
.ptmod-memo-banner-btn{border:1px solid color-mix(in srgb,var(--error,#ef4444) 40%,transparent);background:transparent;color:inherit;font-size:10.5px;padding:1px 6px;border-radius:4px;cursor:pointer;white-space:nowrap;flex-shrink:0}
.ptmod-memo-banner-btn:hover{background:color-mix(in srgb,var(--error,#ef4444) 14%,transparent)}
.ptmod-memo-update-bar{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 7px;margin-bottom:5px;border-radius:7px;font-size:11px;line-height:1.35;color:color-mix(in srgb,var(--foreground,inherit) 92%,transparent);background:color-mix(in srgb,var(--primary,#2F71E3) 10%,transparent);border:1px solid color-mix(in srgb,var(--primary,#2F71E3) 24%,transparent);flex-shrink:0}
.ptmod-memo-update-bar[hidden]{display:none}
.ptmod-memo-update-bar[data-tone="ok"]{background:color-mix(in srgb,var(--success,#22c55e) 11%,transparent);border-color:color-mix(in srgb,var(--success,#22c55e) 26%,transparent)}
.ptmod-memo-update-bar[data-tone="error"]{color:var(--error,#ef4444);background:color-mix(in srgb,var(--error,#ef4444) 10%,transparent);border-color:color-mix(in srgb,var(--error,#ef4444) 28%,transparent)}
.ptmod-memo-update-msg{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ptmod-memo-update-acts{display:inline-flex;align-items:center;gap:4px;flex-shrink:0}
.ptmod-memo-upd-btn{border:1px solid color-mix(in srgb,var(--foreground,currentColor) 18%,transparent);background:transparent;color:inherit;font-size:10.5px;font-weight:var(--agy-fw-medium,500);padding:1px 6px;border-radius:5px;cursor:pointer;white-space:nowrap;line-height:1.45;transition:background 100ms ease,opacity 100ms ease}
.ptmod-memo-upd-btn:hover{background:color-mix(in srgb,var(--foreground,currentColor) 8%,transparent)}
.ptmod-memo-upd-btn[data-primary="true"]{border-color:var(--primary,#2F71E3);background:var(--primary,#2F71E3);color:var(--primary-foreground,#fff)}
.ptmod-memo-upd-btn[data-primary="true"]:hover{opacity:.9}
.ptmod-memo-upd-btn:disabled{opacity:.55;cursor:default}
.ptmod-memo-pane{display:flex;flex-direction:column;flex:1;min-height:0}
.ptmod-memo-pane[hidden]{display:none}
.ptmod-memo-ghost-row{display:flex;align-items:center;gap:7px;padding:5px 7px;margin-bottom:5px;border-radius:7px;background:var(--muted,rgba(128,128,128,.07));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--foreground,currentColor) 12%,transparent);flex-shrink:0}
.ptmod-memo-ghost-row[hidden]{display:none}
.ptmod-memo-ghost-row:focus-within{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--primary,#2F71E3) 55%,transparent)}
.ptmod-memo-ghost-ico{display:inline-flex;color:var(--muted-foreground,currentColor);flex-shrink:0}
.ptmod-memo-ghost-input{flex:1;min-width:0;height:20px;border:0;background:transparent;color:var(--foreground,inherit);font-size:12.5px;outline:none;padding:0}
.ptmod-memo-ghost-input[data-kind="group"]{font-weight:var(--agy-fw-semibold,600);font-size:12px}
.ptmod-memo-ghost-input::placeholder,.ptmod-memo-textarea::placeholder{color:var(--muted-foreground,currentColor);opacity:.68}
.ptmod-memo-kbd{font-size:10px;line-height:1;padding:2px 4px;border-radius:4px;color:var(--muted-foreground,currentColor);background:color-mix(in srgb,var(--foreground,currentColor) 7%,transparent);flex-shrink:0;user-select:none}
.ptmod-memo-groups{display:flex;flex-direction:column;flex:1;min-height:0;overflow-y:auto;padding-right:1px}
.ptmod-memo-group{padding:5px 0 4px;border-top:1px solid var(--border,rgba(128,128,128,.12));transition:opacity 120ms ease,box-shadow 120ms ease;flex-shrink:0}
.ptmod-memo-group:first-child{border-top:0;padding-top:1px}
.ptmod-memo-group[data-dragging="true"]{opacity:.4}
.ptmod-memo-group[data-drop="before"]{box-shadow:inset 0 2px 0 0 var(--primary,#2F71E3)}
.ptmod-memo-group[data-drop="after"]{box-shadow:inset 0 -2px 0 0 var(--primary,#2F71E3)}
.ptmod-memo-ghead{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:3px 4px;border-radius:6px;user-select:none;transition:background 100ms ease}
.ptmod-memo-ghead:hover{background:var(--muted,rgba(128,128,128,.06))}
.ptmod-memo-ghead[draggable="true"]{cursor:grab}
.ptmod-memo-ghead[draggable="true"]:active{cursor:grabbing}
.ptmod-memo-ghead-left{display:flex;align-items:center;gap:5px;min-width:0;flex:1}
.ptmod-memo-gtoggle{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border:0;border-radius:4px;background:transparent;color:var(--muted-foreground,currentColor);cursor:pointer;padding:0;flex-shrink:0}
.ptmod-memo-gtoggle:hover{color:var(--foreground,inherit)}
.ptmod-memo-gchev{display:inline-flex;transition:transform 140ms ease}
.ptmod-memo-gtitle{font-size:12px;font-weight:var(--agy-fw-semibold,600);color:color-mix(in srgb,var(--foreground,inherit) 92%,transparent);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:text}
.ptmod-memo-gcount{font-size:10.5px;color:var(--muted-foreground,currentColor);font-variant-numeric:tabular-nums;flex-shrink:0}
.ptmod-memo-ghead-right{display:inline-flex;align-items:center;gap:1px;flex-shrink:0}
.ptmod-memo-gacts{display:none;align-items:center;gap:1px}
.ptmod-memo-ghead:hover .ptmod-memo-gacts,.ptmod-memo-ghead:focus-within .ptmod-memo-gacts,.ptmod-memo-gacts[data-active="true"]{display:inline-flex}
.ptmod-memo-gadd-btn{opacity:.65}
.ptmod-memo-ghead:hover .ptmod-memo-gadd-btn,.ptmod-memo-gadd-btn:hover,.ptmod-memo-gadd-btn[data-active="true"]{opacity:1;color:var(--primary,#2F71E3)}
.ptmod-memo-gbody{padding:2px 0 2px 4px}
.ptmod-memo-gbody[hidden]{display:none}
.ptmod-memo-row{display:flex;align-items:flex-start;gap:8px;padding:4px 6px;border-radius:6px;line-height:1.45;font-size:12.5px;color:color-mix(in srgb,var(--foreground,inherit) 88%,transparent);transition:background 100ms ease}
.ptmod-memo-row:hover{background:var(--muted,rgba(128,128,128,.06))}
.ptmod-memo-chk{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;margin-top:1px;border-radius:50%;border:1.5px solid color-mix(in srgb,var(--muted-foreground,currentColor) 70%,transparent);background:transparent;color:var(--primary-foreground,#fff);cursor:pointer;flex-shrink:0;padding:0;transition:background 130ms ease,border-color 130ms ease,transform 100ms ease}
.ptmod-memo-chk:hover{border-color:var(--primary,#2F71E3)}
.ptmod-memo-chk:active{transform:scale(.92)}
.ptmod-memo-row[data-done="true"] .ptmod-memo-chk{background:var(--primary,#2F71E3);border-color:var(--primary,#2F71E3)}
.ptmod-memo-text{flex:1;min-width:0;word-break:break-word;white-space:pre-wrap;user-select:text;cursor:text}
.ptmod-memo-row[data-done="true"] .ptmod-memo-text{text-decoration:line-through;opacity:.52}
.ptmod-memo-edit{flex:1;min-width:0;height:22px;padding:0 5px;border-radius:5px;border:0;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--primary,#2F71E3) 65%,transparent);background:var(--muted,transparent);color:var(--foreground,inherit);font-size:12.5px;outline:none}
.ptmod-memo-acts{display:none;align-items:center;gap:1px;flex-shrink:0}
.ptmod-memo-row:hover .ptmod-memo-acts,.ptmod-memo-row:focus-within .ptmod-memo-acts,.ptmod-memo-acts[data-copied="true"]{display:inline-flex}
.ptmod-memo-icon-btn{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;border:0;border-radius:5px;background:transparent;color:var(--muted-foreground,currentColor);cursor:pointer;padding:0 2px;font-size:10px;transition:background 100ms ease,color 100ms ease}
.ptmod-memo-icon-btn:hover{background:color-mix(in srgb,var(--foreground,currentColor) 9%,transparent);color:var(--foreground,inherit)}
.ptmod-memo-icon-btn[data-ok="true"]{color:var(--success,#22c55e)}
.ptmod-memo-icon-btn[data-danger="true"]:hover,.ptmod-memo-icon-btn[data-confirm="true"]{color:var(--error,#ef4444)}
.ptmod-memo-icon-btn[data-confirm="true"]{background:color-mix(in srgb,var(--error,#ef4444) 14%,transparent);padding:0 5px;font-weight:var(--agy-fw-medium,500)}
.ptmod-memo-gadd-row{display:flex;align-items:center;gap:8px;padding:4px 6px;margin-top:2px;border-radius:6px;background:var(--muted,rgba(128,128,128,.07));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--primary,#2F71E3) 45%,transparent)}
.ptmod-memo-gadd-dot{width:14px;height:14px;border-radius:50%;border:1.5px dashed color-mix(in srgb,var(--muted-foreground,currentColor) 65%,transparent);flex-shrink:0}
.ptmod-memo-divider{margin:4px 6px;border-top:1px dashed var(--border,rgba(128,128,128,.16))}
.ptmod-memo-empty{padding:14px 6px;text-align:center;font-size:11.5px;color:var(--muted-foreground,currentColor)}
.ptmod-memo-gempty{padding:3px 6px 2px 24px;font-size:11px;color:var(--muted-foreground,currentColor);opacity:.72}
.ptmod-memo-textarea{display:block;width:100%;min-height:80px;resize:none;padding:7px 8px;border-radius:7px;border:1px solid transparent;background:var(--muted,rgba(128,128,128,.06));color:color-mix(in srgb,var(--foreground,inherit) 92%,transparent);font-family:inherit;font-size:12.5px;line-height:1.55;outline:none;box-sizing:border-box;transition:border-color 120ms ease}
.ptmod-memo-textarea:focus{border-color:color-mix(in srgb,var(--primary,#2F71E3) 50%,transparent)}
.ptmod-memo-foot{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:5px;padding-top:4px;border-top:1px solid var(--border,rgba(128,128,128,.1));font-size:11px;color:var(--muted-foreground,currentColor);flex-shrink:0}
.ptmod-memo-foot-acts{display:inline-flex;align-items:center;gap:2px}
.ptmod-memo-link-btn{border:0;background:transparent;color:var(--muted-foreground,currentColor);font-size:11px;padding:2px 6px;border-radius:5px;cursor:pointer;line-height:1.35;white-space:nowrap;transition:background 100ms ease,color 100ms ease}
.ptmod-memo-link-btn:hover{background:color-mix(in srgb,var(--foreground,currentColor) 8%,transparent);color:var(--foreground,inherit)}
.ptmod-memo-link-btn[data-ok="true"]{color:var(--success,#22c55e)}
.ptmod-memo-link-btn[data-confirm="true"]{color:var(--error,#ef4444);background:color-mix(in srgb,var(--error,#ef4444) 12%,transparent)}
.ptmod-memo-resize{display:flex;align-items:center;justify-content:center;height:10px;cursor:ns-resize;user-select:none;flex-shrink:0;touch-action:none;border-radius:0 0 10px 10px}
.ptmod-memo-resize[hidden]{display:none}
.ptmod-memo-resize-bar{width:28px;height:3px;border-radius:999px;background:color-mix(in srgb,var(--muted-foreground,currentColor) 32%,transparent);transition:background 120ms ease,width 120ms ease}
.ptmod-memo-resize:hover .ptmod-memo-resize-bar,.ptmod-memo-resize[data-dragging="true"] .ptmod-memo-resize-bar{width:46px;background:var(--primary,#2F71E3)}
@media(prefers-reduced-motion:reduce){[data-ptmod-memo-root="overview"],.ptmod-memo-menu{animation:none}.ptmod-memo-chev,.ptmod-memo-gchev,.ptmod-memo-chk,.ptmod-memo-resize-bar{transition:none}}
`;

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgIcon(paths, size = 13, strokeWidth = 1.9) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', String(strokeWidth));
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    return svg;
  }

  const ICONS = {
    chevron: () => svgIcon(['M6 9l6 6 6-6'], 12, 2.2),
    plus: () => svgIcon(['M12 5v14', 'M5 12h14'], 14, 2.1),
    plusSm: () => svgIcon(['M12 5v14', 'M5 12h14'], 12, 2.2),
    list: () => svgIcon(['M8 6h12', 'M8 12h12', 'M8 18h12', 'M3.5 6h.01', 'M3.5 12h.01', 'M3.5 18h.01'], 13, 2),
    circlePlus: () => svgIcon(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 8v8', 'M8 12h8'], 13, 1.9),
    check: () => svgIcon(['M5.5 12.5l4 4L18.5 7.5'], 10, 2.8),
    copy: () => svgIcon(['M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z', 'M5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1'], 12, 1.9),
    close: () => svgIcon(['M18 6L6 18', 'M6 6l12 12'], 12, 2.1),
    up: () => svgIcon(['M12 19V5', 'M6 11l6-6 6 6'], 11, 2.1),
    down: () => svgIcon(['M12 5v14', 'M6 13l6 6 6-6'], 11, 2.1),
    refresh: () => svgIcon(['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6'], 13, 1.9),
    bell: () => svgIcon(['M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9', 'M13.73 21a2 2 0 0 1-3.46 0'], 13, 1.9)
  };

  function el(tag, attrs = null, children = []) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(v));
      }
    }
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child == null || child === false) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  async function copyPlainText(text) {
    if (typeof text !== 'string' || !text) return false;
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch {}
    const prevFocus = document.activeElement;
    const ta = document.createElement('textarea');
    try {
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      return Boolean(document.execCommand('copy'));
    } catch {
      return false;
    } finally {
      ta.remove();
      try { prevFocus?.focus?.(); } catch {}
    }
  }

  function clampOptionalH(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(Math.min(MAX_H, Math.max(MIN_H, n)));
  }

  let state = { version: 2, rev: -1, activeTab: 'tasks', collapsed: false, minBodyHeight: 0, fixedBodyHeight: 0, groups: [], note: '', recoveryMode: false, recoveryError: '', updatedAt: 0 };
  let disposed = false;
  const pendingReplies = new Map();
  let reqSeq = 0;

  function sendAction(action) {
    const fn = globalThis[HOST_BINDING];
    if (disposed || typeof fn !== 'function') return Promise.resolve({ ok: false, code: 'disconnected', error: '插件服务未连接', state });
    const reqId = `r_${Date.now()}_${++reqSeq}`;
    const timeoutMs = action?.type === 'update.apply' ? 60_000 : action?.type === 'update.check' ? 18_000 : 4500;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingReplies.delete(reqId);
        resolve({ ok: false, code: 'timeout', error: '操作超时，请重试', state });
      }, timeoutMs);
      pendingReplies.set(reqId, res => { clearTimeout(timer); resolve(res); });
      try {
        fn(JSON.stringify({ reqId, action }));
      } catch {
        clearTimeout(timer);
        pendingReplies.delete(reqId);
        resolve({ ok: false, code: 'send-failed', error: '通信失败', state });
      }
    });
  }

  function ensureStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(style);
    }
    if (style.textContent !== STYLE_CSS) style.textContent = STYLE_CSS;
  }

  function findOverviewScrollHost(panel) {
    if (!panel) return null;
    const isScrollable = node => /^(auto|scroll|overlay)$/.test(getComputedStyle(node)?.overflowY || '');
    const rows = [...panel.querySelectorAll('[data-testid^="overview-panel-row-"]')];
    if (rows.length) {
      for (let cur = rows[0].parentElement; cur && cur !== panel; cur = cur.parentElement) {
        if (rows.every(r => cur.contains(r)) && isScrollable(cur)) return cur;
      }
    }
    for (const child of panel.children) {
      if (child.getAttribute?.('data-ptmod-memo-root') || child.getAttribute?.('role') === 'separator') continue;
      if (isScrollable(child)) return child;
    }
    return panel;
  }

  let editingItemKey = '';
  let editingGroupId = '';
  let addMenuOpen = false;
  let topComposerMode = '';
  let addingGroupId = '';
  let focusGroupAddId = '';
  let armedDeleteGroupId = '';
  let armedDeleteTimer = null;
  let noteSaveTimer = null;
  let noteDirty = false;
  let noteComposing = false;
  let clearConfirmTimer = null;
  let clearConfirmArmed = false;
  let isResizing = false;
  let transientError = '';
  let transientErrorTimer = null;
  let lastRenderedRev = -2;
  let deferredGroupRender = false;
  let rebuildingGroups = false;
  let submittingGroupAdd = false;
  let activeGroupAddComposing = false;
  const groupAddDrafts = new Map();
  const clearInlineEditState = () => {
    const hadInlineEdit = Boolean(editingItemKey || editingGroupId);
    editingItemKey = '';
    editingGroupId = '';
    activeGroupAddComposing = false;
    const active = document.activeElement;
    if (active && groupListEl.contains(active) && active.tagName === 'INPUT') {
      try { active.blur(); } catch {}
    }
    if (hadInlineEdit) {
      deferredGroupRender = false;
      renderGroups(true);
    }
  };

  const showTransientError = msg => {
    transientError = msg || '操作失败';
    if (transientErrorTimer) clearTimeout(transientErrorTimer);
    transientErrorTimer = setTimeout(() => { transientError = ''; renderBanner(); }, 4000);
    renderBanner();
  };

  const bannerTextEl = el('span');
  const bannerResetBtn = el('button', {
    type: 'button', className: 'ptmod-memo-banner-btn', text: '备份并重置', hidden: true,
    onClick: async () => {
      const res = await sendAction({ type: 'resetCorruptBackup' });
      if (!res.ok) showTransientError(res.error);
    }
  });
  const bannerEl = el('div', { className: 'ptmod-memo-banner', role: 'alert', hidden: true }, [bannerTextEl, bannerResetBtn]);

  function renderBanner() {
    if (state.recoveryMode) {
      bannerTextEl.textContent = '数据文件损坏，已保护原文件暂停写入';
      bannerResetBtn.hidden = false;
      bannerEl.hidden = false;
    } else if (transientError) {
      bannerTextEl.textContent = transientError;
      bannerResetBtn.hidden = true;
      bannerEl.hidden = false;
    } else {
      bannerEl.hidden = true;
    }
  }

  const countEl = el('span', { className: 'ptmod-memo-count', hidden: true });
  const headLeftBtn = el('button', {
    type: 'button', className: 'ptmod-memo-head-left', 'aria-expanded': 'true',
    onClick: () => { addMenuOpen = false; void sendAction({ type: 'setCollapsed', collapsed: !state.collapsed }); }
  }, [el('span', { className: 'ptmod-memo-chev' }, ICONS.chevron()), el('span', { text: '备忘录' }), countEl]);

  const tabTasksBtn = el('button', {
    type: 'button', className: 'ptmod-memo-tab', role: 'tab', 'aria-selected': 'true', text: '清单',
    onClick: () => {
      addMenuOpen = false;
      if (state.collapsed) void sendAction({ type: 'setCollapsed', collapsed: false });
      void sendAction({ type: 'setTab', tab: 'tasks' });
    }
  });
  const tabNoteBtn = el('button', {
    type: 'button', className: 'ptmod-memo-tab', role: 'tab', 'aria-selected': 'false', text: '随手记',
    onClick: () => {
      addMenuOpen = false;
      topComposerMode = '';
      addingGroupId = '';
      if (state.collapsed) void sendAction({ type: 'setCollapsed', collapsed: false });
      void sendAction({ type: 'setTab', tab: 'note' });
    }
  });

  const ensureTasksVisible = async () => {
    if (state.collapsed) await sendAction({ type: 'setCollapsed', collapsed: false });
    if (state.activeTab !== 'tasks') await sendAction({ type: 'setTab', tab: 'tasks' });
  };

  const openNewGroupComposer = async () => {
    addMenuOpen = false;
    clearInlineEditState();
    await ensureTasksVisible();
    addingGroupId = '';
    topComposerMode = 'group';
    renderAll(true);
    queueMicrotask(() => { topInputEl.value = ''; topInputEl.focus(); });
  };

  const openNewTaskComposer = async () => {
    addMenuOpen = false;
    clearInlineEditState();
    await ensureTasksVisible();
    if (state.groups.length > 0) {
      topComposerMode = '';
      const first = state.groups[0];
      if (first.collapsed) await sendAction({ type: 'toggleGroupCollapsed', groupId: first.id });
      addingGroupId = first.id;
      focusGroupAddId = first.id;
      renderAll(true);
    } else {
      addingGroupId = '';
      topComposerMode = 'task';
      renderAll(true);
      queueMicrotask(() => { topInputEl.value = ''; topInputEl.focus(); });
    }
  };

  const plusBtn = el('button', {
    type: 'button', className: 'ptmod-memo-plus-btn', title: '新建清单或事项',
    'aria-label': '新建清单或事项', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    onMousedown: e => e.preventDefault(),
    onClick: () => { addMenuOpen = !addMenuOpen; renderMenu(); }
  }, ICONS.plus());

  let updateState = {
    rev: -1,
    currentVersion: VERSION,
    latestVersion: '',
    updateAvailable: false,
    dismissed: false,
    autoCheck: true,
    releaseUrl: '',
    releaseNotes: '',
    phase: 'idle',
    message: '',
    busy: false
  };
  let upToDateTimer = null;

  function isSafeReleaseLink(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return false;
    try {
      const u = new URL(rawUrl);
      const prefix = '/flycloudW/agy-powertools-mods-memo/releases/tag/';
      if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) return false;
      if (u.hostname.toLowerCase() !== 'github.com' || !u.pathname.startsWith(prefix)) return false;
      return /^v?\d+\.\d+\.\d+$/.test(u.pathname.slice(prefix.length));
    } catch {
      return false;
    }
  }

  const updateMenuLabelEl = el('span', { text: '检查更新' });
  const updateMenuMetaEl = el('span', { className: 'ptmod-memo-menu-meta', text: `v${VERSION}` });
  const autoCheckMetaEl = el('span', { className: 'ptmod-memo-menu-meta', text: '开' });

  const triggerManualCheck = async () => {
    addMenuOpen = false;
    renderMenu();
    if (state.collapsed) await sendAction({ type: 'setCollapsed', collapsed: false });
    const res = await sendAction({ type: 'update.check' });
    if (res.status) applyIncomingUpdate(res.status);
    else if (!res.ok) applyIncomingUpdate({ phase: 'error', message: res.error || '检查更新失败', busy: false });
  };

  const triggerApplyUpdate = async () => {
    addMenuOpen = false;
    renderMenu();
    if (state.collapsed) await sendAction({ type: 'setCollapsed', collapsed: false });
    const res = await sendAction({ type: 'update.apply' });
    if (res.status) applyIncomingUpdate(res.status);
    else if (!res.ok) applyIncomingUpdate({ phase: 'error', message: res.error || '热更新失败', busy: false });
  };

  const toggleAutoCheck = async () => {
    addMenuOpen = false;
    renderMenu();
    const res = await sendAction({ type: 'update.setAutoCheck', enabled: !updateState.autoCheck });
    if (res.status) applyIncomingUpdate(res.status);
    if (!res.ok) showTransientError(res.error || '保存自动检查开关失败');
  };

  const updateBarMsgEl = el('span', { className: 'ptmod-memo-update-msg' });
  const updateBarActsEl = el('div', { className: 'ptmod-memo-update-acts' });
  const updateBarEl = el('div', { className: 'ptmod-memo-update-bar', role: 'status', hidden: true }, [updateBarMsgEl, updateBarActsEl]);

  function renderUpdateUi() {
    const showDot = Boolean(updateState.updateAvailable && !updateState.dismissed);
    if (showDot) plusBtn.setAttribute('data-has-update', 'true');
    else plusBtn.removeAttribute('data-has-update');

    updateMenuLabelEl.textContent = updateState.updateAvailable && updateState.latestVersion
      ? `更新至 v${updateState.latestVersion}`
      : '检查更新';
    updateMenuMetaEl.textContent = `v${updateState.currentVersion || VERSION}`;
    autoCheckMetaEl.textContent = updateState.autoCheck ? '开' : '关';

    updateBarActsEl.replaceChildren();
    updateBarEl.removeAttribute('data-tone');
    updateBarMsgEl.title = updateState.releaseNotes || '';

    const p = updateState.phase;
    if (p === 'checking' || p === 'downloading' || p === 'applying' || p === 'reloading') {
      updateBarMsgEl.textContent = updateState.message || '正在处理更新…';
      updateBarEl.hidden = false;
      applyHeightLayout();
      return;
    }
    if (p === 'up-to-date') {
      updateBarEl.setAttribute('data-tone', 'ok');
      updateBarMsgEl.textContent = updateState.message || `当前已是最新版本 (v${updateState.currentVersion || VERSION})`;
      updateBarEl.hidden = false;
      applyHeightLayout();
      return;
    }
    if (p === 'error') {
      updateBarEl.setAttribute('data-tone', 'error');
      updateBarMsgEl.textContent = updateState.message || '更新检查失败';
      updateBarActsEl.appendChild(el('button', {
        type: 'button', className: 'ptmod-memo-upd-btn', text: '重试',
        onClick: () => void (updateState.updateAvailable ? triggerApplyUpdate() : triggerManualCheck())
      }));
      updateBarActsEl.appendChild(el('button', {
        type: 'button', className: 'ptmod-memo-upd-btn', title: '关闭提示', 'aria-label': '关闭更新提示', text: '×',
        onClick: async () => {
          const res = await sendAction({ type: 'update.dismiss', version: '' });
          if (res.status) applyIncomingUpdate(res.status);
          else applyIncomingUpdate({ phase: updateState.updateAvailable ? 'available' : 'idle', message: '', busy: false });
        }
      }));
      updateBarEl.hidden = false;
      applyHeightLayout();
      return;
    }
    if (updateState.updateAvailable && !updateState.dismissed && updateState.latestVersion) {
      updateBarMsgEl.textContent = `发现新版本 v${updateState.latestVersion}`;
      updateBarActsEl.appendChild(el('button', {
        type: 'button', className: 'ptmod-memo-upd-btn', 'data-primary': 'true', text: '立即更新',
        disabled: Boolean(updateState.busy),
        onClick: () => void triggerApplyUpdate()
      }));
      if (isSafeReleaseLink(updateState.releaseUrl)) {
        updateBarActsEl.appendChild(el('button', {
          type: 'button', className: 'ptmod-memo-upd-btn', text: '日志', title: '在浏览器查看更新日志',
          onClick: () => { try { window.open(updateState.releaseUrl, '_blank', 'noopener,noreferrer'); } catch {} }
        }));
      }
      updateBarActsEl.appendChild(el('button', {
        type: 'button', className: 'ptmod-memo-upd-btn', title: '忽略此版本', 'aria-label': '忽略此版本', text: '×',
        onClick: async () => {
          const res = await sendAction({ type: 'update.dismiss', version: updateState.latestVersion });
          if (res.status) applyIncomingUpdate(res.status);
          if (!res.ok) showTransientError(res.error || '保存更新偏好失败');
        }
      }));
      updateBarEl.hidden = false;
      applyHeightLayout();
      return;
    }
    updateBarEl.hidden = true;
    applyHeightLayout();
  }

  function applyIncomingUpdate(next) {
    if (disposed || !next || typeof next !== 'object') return;
    if (Number.isInteger(next.rev) && next.rev < updateState.rev) return;
    updateState = { ...updateState, ...next };
    if (upToDateTimer) { clearTimeout(upToDateTimer); upToDateTimer = null; }
    if (updateState.phase === 'up-to-date') {
      upToDateTimer = setTimeout(() => {
        upToDateTimer = null;
        if (updateState.phase === 'up-to-date') {
          updateState = { ...updateState, phase: 'idle', message: '' };
          renderUpdateUi();
        }
      }, 3500);
    }
    renderUpdateUi();
  }

  const addMenuEl = el('div', { className: 'ptmod-memo-menu', role: 'menu', hidden: true }, [
    el('button', { type: 'button', className: 'ptmod-memo-menu-item', role: 'menuitem', onMousedown: e => e.preventDefault(), onClick: () => void openNewGroupComposer() }, [ICONS.list(), el('span', { text: '新建清单' })]),
    el('button', { type: 'button', className: 'ptmod-memo-menu-item', role: 'menuitem', onMousedown: e => e.preventDefault(), onClick: () => void openNewTaskComposer() }, [ICONS.circlePlus(), el('span', { text: '新建事项' })]),
    el('div', { className: 'ptmod-memo-menu-sep', role: 'separator' }),
    el('button', { type: 'button', className: 'ptmod-memo-menu-item', role: 'menuitem', onMousedown: e => e.preventDefault(), onClick: () => void (updateState.updateAvailable ? triggerApplyUpdate() : triggerManualCheck()) }, [ICONS.refresh(), updateMenuLabelEl, updateMenuMetaEl]),
    el('button', { type: 'button', className: 'ptmod-memo-menu-item', role: 'menuitem', onMousedown: e => e.preventDefault(), onClick: () => void toggleAutoCheck() }, [ICONS.bell(), el('span', { text: '自动检查更新' }), autoCheckMetaEl])
  ]);
  const addWrapEl = el('div', { className: 'ptmod-memo-add-wrap' }, [plusBtn, addMenuEl]);

  const headerEl = el('div', { className: 'ptmod-memo-head' }, [
    headLeftBtn,
    el('div', { className: 'ptmod-memo-head-right' }, [
      el('div', { className: 'ptmod-memo-tabs', role: 'tablist', 'aria-label': '备忘录模式' }, [tabTasksBtn, tabNoteBtn]),
      addWrapEl
    ])
  ]);

  let isTopComposing = false;
  const topGhostIcoEl = el('span', { className: 'ptmod-memo-ghost-ico' });
  const topInputEl = el('input', { type: 'text', className: 'ptmod-memo-ghost-input' });
  const closeTopForm = () => {
    if (!topComposerMode) return;
    topComposerMode = '';
    topInputEl.value = '';
    renderAll(true);
  };
  const submitTopForm = async () => {
    const val = topInputEl.value.trim();
    const mode = topComposerMode;
    if (!val) { closeTopForm(); return; }
    const res = mode === 'group'
      ? await sendAction({ type: 'addGroup', title: val })
      : await sendAction({ type: 'addTask', text: val });
    if (!res.ok) { showTransientError(res.error); return; }
    topInputEl.value = '';
    topComposerMode = '';
    if (mode === 'group' && res.state?.groups?.[0]?.id) {
      addingGroupId = res.state.groups[0].id;
      focusGroupAddId = res.state.groups[0].id;
    }
    renderAll(true);
  };
  topInputEl.addEventListener('compositionstart', () => { isTopComposing = true; });
  topInputEl.addEventListener('compositionend', () => { isTopComposing = false; });
  topInputEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !isTopComposing && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); void submitTopForm(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeTopForm(); }
  });
  topInputEl.addEventListener('blur', () => { if (!topInputEl.value.trim()) closeTopForm(); });
  const topGhostRowEl = el('div', { className: 'ptmod-memo-ghost-row', hidden: true }, [
    topGhostIcoEl,
    topInputEl,
    el('span', { className: 'ptmod-memo-kbd', text: '↵' })
  ]);

  async function runAndCheck(action) {
    const res = await sendAction(action);
    if (!res.ok) showTransientError(res.error);
    return res;
  }

  function buildItemRow(groupId, task) {
    const itemKey = `${groupId}:${task.id}`;
    const row = el('div', { className: 'ptmod-memo-row', role: 'listitem', 'data-done': String(Boolean(task.done)) });
    const chk = el('button', {
      type: 'button', className: 'ptmod-memo-chk', role: 'checkbox',
      'aria-checked': String(Boolean(task.done)),
      title: task.done ? '标为未完成' : '标为已完成',
      onClick: () => { clearInlineEditState(); void runAndCheck({ type: 'toggleTask', groupId, id: task.id }); }
    }, task.done ? ICONS.check() : null);

    let centerEl;
    if (editingItemKey === itemKey) {
      let editComposing = false;
      const editInput = el('input', { type: 'text', className: 'ptmod-memo-edit' });
      editInput.value = task.text;
      const finish = async save => {
        if (editingItemKey !== itemKey) return;
        editingItemKey = '';
        const nextText = editInput.value.trim();
        if (save && nextText && nextText !== task.text) {
          const res = await runAndCheck({ type: 'editTask', groupId, id: task.id, text: nextText });
          if (!res.ok || deferredGroupRender || editInput.isConnected) { deferredGroupRender = false; renderGroups(true); }
        } else {
          deferredGroupRender = false;
          renderGroups(true);
        }
      };
      editInput.addEventListener('compositionstart', () => { editComposing = true; });
      editInput.addEventListener('compositionend', () => { editComposing = false; });
      editInput.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !editComposing && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); void finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); void finish(false); }
      });
      editInput.addEventListener('blur', () => { if (!rebuildingGroups && editInput.isConnected) void finish(true); });
      queueMicrotask(() => { editInput.focus(); editInput.select(); });
      centerEl = editInput;
    } else {
      centerEl = el('span', {
        className: 'ptmod-memo-text', title: '双击编辑事项', text: task.text,
        onDblclick: () => { editingItemKey = itemKey; renderGroups(true); }
      });
    }

    const acts = el('div', { className: 'ptmod-memo-acts' });
    const copyBtn = el('button', { type: 'button', className: 'ptmod-memo-icon-btn', title: '复制此事项', 'aria-label': '复制此事项', onMousedown: e => e.preventDefault() }, ICONS.copy());
    copyBtn.addEventListener('click', async () => {
      if (!(await copyPlainText(task.text))) return;
      copyBtn.replaceChildren(ICONS.check());
      copyBtn.setAttribute('data-ok', 'true');
      acts.setAttribute('data-copied', 'true');
      setTimeout(() => {
        copyBtn.replaceChildren(ICONS.copy());
        copyBtn.removeAttribute('data-ok');
        acts.removeAttribute('data-copied');
      }, 1200);
    });
    const delBtn = el('button', {
      type: 'button', className: 'ptmod-memo-icon-btn', 'data-danger': 'true',
      title: '删除事项', 'aria-label': '删除事项',
      onMousedown: e => e.preventDefault(),
      onClick: () => { clearInlineEditState(); void runAndCheck({ type: 'deleteTask', groupId, id: task.id }); }
    }, ICONS.close());
    acts.appendChild(copyBtn);
    acts.appendChild(delBtn);
    row.appendChild(chk);
    row.appendChild(centerEl);
    row.appendChild(acts);
    return row;
  }

  function buildGroupHeader(group, pendingCount, index, total) {
    const left = el('div', { className: 'ptmod-memo-ghead-left' });
    left.appendChild(el('button', {
      type: 'button', className: 'ptmod-memo-gtoggle', title: group.collapsed ? '展开清单' : '折叠清单',
      'aria-expanded': String(!group.collapsed),
      onMousedown: e => e.preventDefault(),
      onClick: () => { clearInlineEditState(); void runAndCheck({ type: 'toggleGroupCollapsed', groupId: group.id }); }
    }, el('span', { className: 'ptmod-memo-gchev' }, ICONS.chevron())));

    if (editingGroupId === group.id) {
      let comp = false;
      const inp = el('input', { type: 'text', className: 'ptmod-memo-edit' });
      inp.value = group.title;
      const finish = async save => {
        if (editingGroupId !== group.id) return;
        editingGroupId = '';
        const nextTitle = inp.value.trim();
        if (save && nextTitle && nextTitle !== group.title) {
          const res = await runAndCheck({ type: 'renameGroup', groupId: group.id, title: nextTitle });
          if (!res.ok || deferredGroupRender || inp.isConnected) { deferredGroupRender = false; renderGroups(true); }
        } else {
          deferredGroupRender = false;
          renderGroups(true);
        }
      };
      inp.addEventListener('compositionstart', () => { comp = true; });
      inp.addEventListener('compositionend', () => { comp = false; });
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !comp && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); void finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); void finish(false); }
      });
      inp.addEventListener('blur', () => { if (!rebuildingGroups && inp.isConnected) void finish(true); });
      queueMicrotask(() => { inp.focus(); inp.select(); });
      left.appendChild(inp);
    } else {
      left.appendChild(el('span', {
        className: 'ptmod-memo-gtitle', title: '双击重命名清单（拖动标题可排序）', text: group.title,
        onDblclick: () => { editingGroupId = group.id; renderGroups(true); }
      }));
      if (pendingCount > 0) left.appendChild(el('span', { className: 'ptmod-memo-gcount', text: String(pendingCount) }));
    }

    const acts = el('div', { className: 'ptmod-memo-gacts' });
    if (index > 0) {
      acts.appendChild(el('button', {
        type: 'button', className: 'ptmod-memo-icon-btn', title: '上移清单', 'aria-label': '上移清单',
        onMousedown: e => e.preventDefault(),
        onClick: () => { clearInlineEditState(); void runAndCheck({ type: 'moveGroup', groupId: group.id, direction: 'up' }); }
      }, ICONS.up()));
    }
    if (index < total - 1) {
      acts.appendChild(el('button', {
        type: 'button', className: 'ptmod-memo-icon-btn', title: '下移清单', 'aria-label': '下移清单',
        onMousedown: e => e.preventDefault(),
        onClick: () => { clearInlineEditState(); void runAndCheck({ type: 'moveGroup', groupId: group.id, direction: 'down' }); }
      }, ICONS.down()));
    }
    const copyGrpBtn = el('button', { type: 'button', className: 'ptmod-memo-icon-btn', title: '复制本清单待办', onMousedown: e => e.preventDefault() }, ICONS.copy());
    copyGrpBtn.addEventListener('click', async () => {
      const pending = group.items.filter(t => !t.done);
      const src = pending.length ? pending : group.items;
      const payload = src.length ? `${group.title}\n${src.map(t => t.text).join('\n')}` : group.title;
      if (!(await copyPlainText(payload))) return;
      copyGrpBtn.replaceChildren(ICONS.check());
      copyGrpBtn.setAttribute('data-ok', 'true');
      acts.setAttribute('data-active', 'true');
      setTimeout(() => {
        copyGrpBtn.replaceChildren(ICONS.copy());
        copyGrpBtn.removeAttribute('data-ok');
        acts.removeAttribute('data-active');
      }, 1200);
    });

    const isArmed = armedDeleteGroupId === group.id;
    const delGrpBtn = el('button', {
      type: 'button', className: 'ptmod-memo-icon-btn', 'data-danger': 'true',
      'data-confirm': isArmed ? 'true' : null,
      title: isArmed ? '再次点击确认删除该清单及事项' : '删除清单',
      onMousedown: e => e.preventDefault()
    }, isArmed ? '删?' : ICONS.close());
    if (isArmed) acts.setAttribute('data-active', 'true');
    delGrpBtn.addEventListener('click', () => {
      clearInlineEditState();
      if (!group.items.length || armedDeleteGroupId === group.id) {
        armedDeleteGroupId = '';
        if (armedDeleteTimer) { clearTimeout(armedDeleteTimer); armedDeleteTimer = null; }
        groupAddDrafts.delete(group.id);
        if (addingGroupId === group.id) addingGroupId = '';
        void runAndCheck({ type: 'deleteGroup', groupId: group.id });
        return;
      }
      armedDeleteGroupId = group.id;
      if (armedDeleteTimer) clearTimeout(armedDeleteTimer);
      armedDeleteTimer = setTimeout(() => { armedDeleteGroupId = ''; renderGroups(false); }, 3000);
      renderGroups(true);
    });
    acts.appendChild(copyGrpBtn);
    acts.appendChild(delGrpBtn);

    const addItemBtn = el('button', {
      type: 'button', className: 'ptmod-memo-icon-btn ptmod-memo-gadd-btn',
      'data-active': addingGroupId === group.id ? 'true' : null,
      title: '在此清单下添加事项', 'aria-label': `在${group.title}下添加事项`,
      onMousedown: e => e.preventDefault(),
      onClick: async () => {
        const wasAddingHere = addingGroupId === group.id;
        clearInlineEditState();
        addMenuOpen = false;
        topComposerMode = '';
        if (wasAddingHere) { groupAddDrafts.delete(group.id); addingGroupId = ''; renderAll(true); return; }
        if (group.collapsed) {
          const res = await runAndCheck({ type: 'toggleGroupCollapsed', groupId: group.id });
          if (!res.ok) return;
        }
        addingGroupId = group.id;
        focusGroupAddId = group.id;
        renderAll(true);
      }
    }, ICONS.plusSm());

    return el('div', { className: 'ptmod-memo-ghead' }, [
      left,
      el('div', { className: 'ptmod-memo-ghead-right' }, [acts, addItemBtn])
    ]);
  }

  const groupListEl = el('div', { className: 'ptmod-memo-groups' });
  const taskSummaryEl = el('span', { text: '' });
  const copyPendingBtn = el('button', { type: 'button', className: 'ptmod-memo-link-btn', text: '复制待办' });
  const clearDoneBtn = el('button', { type: 'button', className: 'ptmod-memo-link-btn', text: '清理已完成', hidden: true });
  const taskFootEl = el('div', { className: 'ptmod-memo-foot' }, [
    taskSummaryEl,
    el('div', { className: 'ptmod-memo-foot-acts' }, [copyPendingBtn, clearDoneBtn])
  ]);

  copyPendingBtn.addEventListener('click', async () => {
    const blocks = [];
    for (const g of state.groups) {
      const pending = g.items.filter(t => !t.done);
      const src = pending.length ? pending : g.items;
      if (src.length) blocks.push(`${g.title}\n${src.map(t => t.text).join('\n')}`);
    }
    if (!blocks.length) return;
    if (await copyPlainText(blocks.join('\n\n'))) {
      copyPendingBtn.textContent = '已复制';
      copyPendingBtn.setAttribute('data-ok', 'true');
      setTimeout(() => { copyPendingBtn.textContent = '复制待办'; copyPendingBtn.removeAttribute('data-ok'); }, 1300);
    }
  });
  clearDoneBtn.addEventListener('click', () => { clearInlineEditState(); void runAndCheck({ type: 'clearCompleted' }); });

  const tasksPaneEl = el('div', { className: 'ptmod-memo-pane' }, [
    topGhostRowEl,
    groupListEl,
    taskFootEl
  ]);

  let draggingGroupId = '';
  const clearDropIndicators = () => {
    for (const node of groupListEl.querySelectorAll('.ptmod-memo-group')) {
      node.removeAttribute('data-drop');
      node.removeAttribute('data-dragging');
    }
  };

  function buildGroupCard(group, index, total) {
    const pending = group.items.filter(t => !t.done);
    const completed = group.items.filter(t => t.done);
    const isAddingHere = addingGroupId === group.id;
    const gHead = buildGroupHeader(group, pending.length, index, total);
    const gBody = el('div', { className: 'ptmod-memo-gbody', hidden: Boolean(group.collapsed) });

    if (!group.collapsed) {
      for (const task of pending) gBody.appendChild(buildItemRow(group.id, task));
      if (pending.length && completed.length) gBody.appendChild(el('div', { className: 'ptmod-memo-divider' }));
      for (const task of completed) gBody.appendChild(buildItemRow(group.id, task));
      if (!group.items.length && !isAddingHere) {
        gBody.appendChild(el('div', { className: 'ptmod-memo-gempty', text: '暂无事项' }));
      }
      if (isAddingHere) {
        let comp = false;
        const gAddInput = el('input', {
          type: 'text', className: 'ptmod-memo-ghost-input',
          placeholder: '输入事项，回车添加…', 'aria-label': `在${group.title}下添加事项`
        });
        gAddInput.value = groupAddDrafts.get(group.id) || '';
        const closeGroupAdd = () => {
          if (addingGroupId !== group.id) return;
          groupAddDrafts.delete(group.id);
          addingGroupId = '';
          activeGroupAddComposing = false;
          deferredGroupRender = false;
          renderGroups(true);
        };
        const submitItem = async () => {
          if (submittingGroupAdd) return;
          const text = gAddInput.value.trim();
          if (!text) { closeGroupAdd(); return; }
          focusGroupAddId = group.id;
          submittingGroupAdd = true;
          const res = await runAndCheck({ type: 'addTask', groupId: group.id, text });
          submittingGroupAdd = false;
          if (!res.ok) {
            focusGroupAddId = '';
            if (res.code === 'group-not-found') {
              groupAddDrafts.delete(group.id);
              addingGroupId = '';
              deferredGroupRender = false;
              renderGroups(true);
            } else if (deferredGroupRender) {
              deferredGroupRender = false;
              renderGroups(true);
            }
            return;
          }
          groupAddDrafts.delete(group.id);
          deferredGroupRender = false;
          renderGroups(true);
        };
        gAddInput.addEventListener('compositionstart', () => { comp = true; activeGroupAddComposing = true; });
        gAddInput.addEventListener('compositionend', () => { comp = false; activeGroupAddComposing = false; });
        gAddInput.addEventListener('input', () => {
          if (gAddInput.value) groupAddDrafts.set(group.id, gAddInput.value);
          else groupAddDrafts.delete(group.id);
          if (!gAddInput.value && !comp && deferredGroupRender) {
            focusGroupAddId = group.id;
            deferredGroupRender = false;
            renderGroups(true);
          }
        });
        gAddInput.addEventListener('keydown', e => {
          if (e.key === 'Enter' && !comp && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); void submitItem(); }
          else if (e.key === 'Escape') { e.preventDefault(); closeGroupAdd(); }
        });
        gAddInput.addEventListener('blur', () => {
          if (rebuildingGroups || !gAddInput.isConnected) return;
          if (!gAddInput.value.trim()) closeGroupAdd();
          else if (deferredGroupRender) { deferredGroupRender = false; renderGroups(true); }
        });
        gBody.appendChild(el('div', { className: 'ptmod-memo-gadd-row' }, [
          el('span', { className: 'ptmod-memo-gadd-dot', 'aria-hidden': 'true' }),
          gAddInput,
          el('span', { className: 'ptmod-memo-kbd', text: '↵' })
        ]));
        if (focusGroupAddId === group.id) {
          focusGroupAddId = '';
          queueMicrotask(() => gAddInput.focus());
        }
      }
    }

    const groupEl = el('div', { className: 'ptmod-memo-group', 'data-collapsed': String(Boolean(group.collapsed)) }, [gHead, gBody]);

    if (total > 1 && editingGroupId !== group.id) {
      gHead.setAttribute('draggable', 'true');
      gHead.addEventListener('dragstart', e => {
        if (e.target?.closest?.('button, input')) { e.preventDefault(); return; }
        draggingGroupId = group.id;
        groupEl.setAttribute('data-dragging', 'true');
        if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', group.id); }
      });
      gHead.addEventListener('dragend', () => {
        draggingGroupId = '';
        clearDropIndicators();
        if (deferredGroupRender) { deferredGroupRender = false; renderGroups(); }
      });
    }
    groupEl.addEventListener('dragover', e => {
      if (!draggingGroupId || draggingGroupId === group.id) return;
      e.preventDefault();
      const rect = groupEl.getBoundingClientRect();
      groupEl.setAttribute('data-drop', e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
    });
    groupEl.addEventListener('dragleave', e => {
      if (!groupEl.contains(e.relatedTarget)) groupEl.removeAttribute('data-drop');
    });
    groupEl.addEventListener('drop', e => {
      if (!draggingGroupId || draggingGroupId === group.id) return;
      e.preventDefault();
      const pos = groupEl.getAttribute('data-drop') || 'before';
      const fromIdx = state.groups.findIndex(g => g.id === draggingGroupId);
      const targetIdx = state.groups.findIndex(g => g.id === group.id);
      const movedId = draggingGroupId;
      draggingGroupId = '';
      clearDropIndicators();
      if (fromIdx < 0 || targetIdx < 0) return;
      let toIndex = pos === 'after' ? targetIdx + 1 : targetIdx;
      if (fromIdx < toIndex) toIndex -= 1;
      if (toIndex !== fromIdx) void runAndCheck({ type: 'moveGroup', groupId: movedId, toIndex });
    });

    return groupEl;
  }

  function hasActiveInlineEdit() {
    if (draggingGroupId || submittingGroupAdd) return true;
    const active = document.activeElement;
    if (!active || !groupListEl.contains(active) || active.tagName !== 'INPUT') return false;
    if ((editingItemKey || editingGroupId) && active.classList.contains('ptmod-memo-edit')) return true;
    if (addingGroupId && active.classList.contains('ptmod-memo-ghost-input') && (active.value.length > 0 || activeGroupAddComposing)) return true;
    return false;
  }

  function renderGroups(force = false) {
    if (!force && hasActiveInlineEdit()) { deferredGroupRender = true; return; }
    deferredGroupRender = false;
    activeGroupAddComposing = false;
    if (addingGroupId && !state.groups.some(g => g.id === addingGroupId)) {
      groupAddDrafts.delete(addingGroupId);
      addingGroupId = '';
    }
    const scrollTop = groupListEl.scrollTop;
    rebuildingGroups = true;
    try {
      groupListEl.replaceChildren();
    } finally {
      rebuildingGroups = false;
    }
    let totalPending = 0;
    let totalDone = 0;
    for (const g of state.groups) {
      for (const t of g.items) { if (t.done) totalDone++; else totalPending++; }
    }
    if (!state.groups.length) {
      groupListEl.appendChild(el('div', { className: 'ptmod-memo-empty', text: '点击右上角 + 新建清单或事项' }));
    } else {
      state.groups.forEach((g, idx) => groupListEl.appendChild(buildGroupCard(g, idx, state.groups.length)));
    }
    groupListEl.scrollTop = scrollTop;
    taskSummaryEl.textContent = state.groups.length ? `待办 ${totalPending}` : '全局同步';
    copyPendingBtn.hidden = totalPending + totalDone === 0;
    clearDoneBtn.hidden = totalDone === 0;
    clearDoneBtn.textContent = totalDone ? `清理已完成 (${totalDone})` : '清理已完成';
  }

  const noteAreaEl = el('textarea', {
    className: 'ptmod-memo-textarea',
    placeholder: '随手记点想法、命令或临时片段…（自动保存）',
    'aria-label': '随手记'
  });
  const noteCountEl = el('span', { text: '0 字' });
  const copyNoteBtn = el('button', { type: 'button', className: 'ptmod-memo-link-btn', text: '复制全文' });
  const clearNoteBtn = el('button', { type: 'button', className: 'ptmod-memo-link-btn', text: '清空' });

  const syncNoteHeight = () => {
    if (state.activeTab !== 'note' || state.collapsed) return;
    if (isResizing || state.fixedBodyHeight > 0) {
      noteAreaEl.style.flex = '1';
      noteAreaEl.style.height = '';
      return;
    }
    noteAreaEl.style.flex = '1 0 auto';
    noteAreaEl.style.height = 'auto';
    const nextH = Math.max(80, Math.min(MAX_H - 44, noteAreaEl.scrollHeight));
    noteAreaEl.style.height = `${nextH}px`;
  };

  const resetClearConfirm = () => {
    clearConfirmArmed = false;
    if (clearConfirmTimer) { clearTimeout(clearConfirmTimer); clearConfirmTimer = null; }
    clearNoteBtn.textContent = '清空';
    clearNoteBtn.removeAttribute('data-confirm');
  };

  const flushNoteSave = async () => {
    if (noteSaveTimer) { clearTimeout(noteSaveTimer); noteSaveTimer = null; }
    if (!noteDirty || noteComposing) return;
    const draft = noteAreaEl.value;
    const res = await sendAction({ type: 'setNote', note: draft });
    if (!res.ok) {
      noteCountEl.textContent = `${noteAreaEl.value.length} 字 · 未保存`;
      showTransientError(res.error);
      return;
    }
    if (noteAreaEl.value === draft) noteDirty = false;
    renderNote();
  };

  noteAreaEl.addEventListener('compositionstart', () => { noteComposing = true; });
  noteAreaEl.addEventListener('compositionend', () => {
    noteComposing = false;
    if (noteDirty) {
      if (noteSaveTimer) clearTimeout(noteSaveTimer);
      noteSaveTimer = setTimeout(() => { void flushNoteSave(); }, 350);
    }
  });
  noteAreaEl.addEventListener('input', () => {
    noteDirty = true;
    noteCountEl.textContent = `${noteAreaEl.value.length} 字 · 保存中…`;
    resetClearConfirm();
    syncNoteHeight();
    if (noteComposing) return;
    if (noteSaveTimer) clearTimeout(noteSaveTimer);
    noteSaveTimer = setTimeout(() => { void flushNoteSave(); }, 350);
  });
  noteAreaEl.addEventListener('blur', () => { void flushNoteSave(); });

  copyNoteBtn.addEventListener('click', async () => {
    if (!noteAreaEl.value) return;
    if (await copyPlainText(noteAreaEl.value)) {
      copyNoteBtn.textContent = '已复制';
      copyNoteBtn.setAttribute('data-ok', 'true');
      setTimeout(() => { copyNoteBtn.textContent = '复制全文'; copyNoteBtn.removeAttribute('data-ok'); }, 1300);
    }
  });

  clearNoteBtn.addEventListener('click', async () => {
    if (!noteAreaEl.value) return;
    if (!clearConfirmArmed) {
      clearConfirmArmed = true;
      clearNoteBtn.textContent = '确认清空?';
      clearNoteBtn.setAttribute('data-confirm', 'true');
      clearConfirmTimer = setTimeout(resetClearConfirm, 3000);
      return;
    }
    resetClearConfirm();
    if (noteSaveTimer) { clearTimeout(noteSaveTimer); noteSaveTimer = null; }
    const res = await runAndCheck({ type: 'setNote', note: '' });
    if (res.ok) {
      noteAreaEl.value = '';
      noteDirty = false;
      syncNoteHeight();
      renderNote();
    }
  });

  const notePaneEl = el('div', { className: 'ptmod-memo-pane', hidden: true }, [
    noteAreaEl,
    el('div', { className: 'ptmod-memo-foot' }, [
      noteCountEl,
      el('div', { className: 'ptmod-memo-foot-acts' }, [copyNoteBtn, clearNoteBtn])
    ])
  ]);

  const bodyEl = el('div', { className: 'ptmod-memo-body' }, [bannerEl, updateBarEl, tasksPaneEl, notePaneEl]);
  const resizeHandleEl = el('div', {
    className: 'ptmod-memo-resize',
    title: '上下拖动调整高度（双击恢复自动随内容增高）',
    'aria-label': '调整备忘录高度'
  }, el('div', { className: 'ptmod-memo-resize-bar' }));

  const measureNaturalBodyHeight = () => {
    const prevH = bodyEl.style.height;
    const prevMin = bodyEl.style.minHeight;
    const prevMax = bodyEl.style.maxHeight;
    bodyEl.style.height = 'auto';
    bodyEl.style.minHeight = '';
    bodyEl.style.maxHeight = `${MAX_H}px`;
    if (state.activeTab === 'note') {
      noteAreaEl.style.flex = '1 0 auto';
      noteAreaEl.style.height = 'auto';
      noteAreaEl.style.height = `${Math.max(80, Math.min(MAX_H - 44, noteAreaEl.scrollHeight))}px`;
    }
    const natural = Math.ceil(bodyEl.getBoundingClientRect().height);
    bodyEl.style.height = prevH;
    bodyEl.style.minHeight = prevMin;
    bodyEl.style.maxHeight = prevMax;
    return natural;
  };

  let resizeStartY = 0;
  let resizeStartH = 160;
  let resizeLastH = 160;

  resizeHandleEl.addEventListener('pointerdown', e => {
    if (e.button !== 0 || state.collapsed) return;
    e.preventDefault();
    isResizing = true;
    resizeStartY = e.clientY;
    resizeStartH = Math.round(bodyEl.getBoundingClientRect().height) || 160;
    resizeLastH = resizeStartH;
    resizeHandleEl.setAttribute('data-dragging', 'true');
    bodyEl.style.minHeight = '';
    bodyEl.style.height = `${resizeStartH}px`;
    syncNoteHeight();
    try { resizeHandleEl.setPointerCapture(e.pointerId); } catch {}
  });
  resizeHandleEl.addEventListener('pointermove', e => {
    if (!isResizing) return;
    resizeLastH = Math.round(Math.min(MAX_H, Math.max(MIN_H, resizeStartH + (e.clientY - resizeStartY))));
    bodyEl.style.height = `${resizeLastH}px`;
  });
  const endResize = e => {
    if (!isResizing) return;
    isResizing = false;
    resizeHandleEl.removeAttribute('data-dragging');
    try { resizeHandleEl.releasePointerCapture(e.pointerId); } catch {}
    const naturalH = measureNaturalBodyHeight();
    if (resizeLastH >= naturalH - 4) {
      void runAndCheck({ type: 'setHeightPrefs', minBodyHeight: resizeLastH, fixedBodyHeight: 0 });
    } else {
      void runAndCheck({ type: 'setHeightPrefs', minBodyHeight: 0, fixedBodyHeight: resizeLastH });
    }
  };
  resizeHandleEl.addEventListener('pointerup', endResize);
  resizeHandleEl.addEventListener('pointercancel', endResize);
  resizeHandleEl.addEventListener('dblclick', () => {
    void runAndCheck({ type: 'setHeightPrefs', minBodyHeight: 0, fixedBodyHeight: 0 });
  });

  const cardEl = el('section', { className: 'ptmod-memo-card', 'data-collapsed': 'false' }, [headerEl, bodyEl, resizeHandleEl]);
  const rootEl = el('div', {
    [ROOT_ATTR]: 'overview',
    'data-agy-ext-root': PLUGIN_ID,
    'data-ptmod-memo-version': VERSION
  }, cardEl);

  function normalizeIncoming(next) {
    if (!next || typeof next !== 'object') return state;
    const groups = Array.isArray(next.groups)
      ? next.groups
      : Array.isArray(next.tasks)
        ? [{ id: 'g_default', title: '默认清单', collapsed: false, items: next.tasks }]
        : state.groups;
    return {
      ...next,
      rev: Number.isInteger(next.rev) ? next.rev : state.rev,
      groups,
      recoveryMode: Boolean(next.recoveryMode),
      recoveryError: typeof next.recoveryError === 'string' ? next.recoveryError : '',
      minBodyHeight: clampOptionalH(next.minBodyHeight),
      fixedBodyHeight: clampOptionalH(next.fixedBodyHeight)
    };
  }

  function renderMenu() {
    addMenuEl.hidden = !addMenuOpen;
    plusBtn.setAttribute('aria-expanded', String(addMenuOpen));
  }

  function applyHeightLayout() {
    if (disposed || isResizing || state.collapsed) return;
    bodyEl.style.maxHeight = `${MAX_H}px`;
    if (state.fixedBodyHeight > 0) {
      bodyEl.style.height = `${state.fixedBodyHeight}px`;
      bodyEl.style.minHeight = '';
    } else {
      bodyEl.style.height = 'auto';
      bodyEl.style.minHeight = state.minBodyHeight > 0 ? `${state.minBodyHeight}px` : '';
    }
    syncNoteHeight();
  }

  function renderNote() {
    const isFocused = document.activeElement === noteAreaEl;
    if (!noteDirty && !isFocused && noteAreaEl.value !== state.note) {
      noteAreaEl.value = state.note;
    } else if (!noteDirty && isFocused && !noteComposing && noteAreaEl.value !== state.note) {
      const start = noteAreaEl.selectionStart;
      const end = noteAreaEl.selectionEnd;
      noteAreaEl.value = state.note;
      try { noteAreaEl.setSelectionRange(start, end); } catch {}
    }
    const len = noteAreaEl.value.length;
    noteCountEl.textContent = noteDirty ? `${len} 字 · 未保存` : `${len} 字 · 已保存`;
    copyNoteBtn.hidden = !len;
    clearNoteBtn.hidden = !len;
    syncNoteHeight();
  }

  function renderAll(force = false) {
    if (disposed) return;
    if (!force && state.rev >= 0 && state.rev === lastRenderedRev) return;
    lastRenderedRev = state.rev;
    let pendingCount = 0;
    for (const g of state.groups) {
      for (const t of g.items || []) if (!t.done) pendingCount++;
    }
    countEl.textContent = String(pendingCount);
    countEl.hidden = pendingCount === 0;
    const collapsed = Boolean(state.collapsed);
    const isTasks = state.activeTab !== 'note';
    cardEl.setAttribute('data-collapsed', String(collapsed));
    headLeftBtn.setAttribute('aria-expanded', String(!collapsed));
    bodyEl.hidden = collapsed;
    resizeHandleEl.hidden = collapsed;

    renderBanner();
    renderMenu();
    topGhostRowEl.hidden = !topComposerMode;
    if (topComposerMode === 'group') {
      topGhostIcoEl.replaceChildren(ICONS.list());
      topInputEl.setAttribute('data-kind', 'group');
      topInputEl.placeholder = '输入清单名称…';
      topInputEl.setAttribute('aria-label', '新建清单');
    } else if (topComposerMode === 'task') {
      topGhostIcoEl.replaceChildren(el('span', { className: 'ptmod-memo-gadd-dot', 'aria-hidden': 'true' }));
      topInputEl.setAttribute('data-kind', 'task');
      topInputEl.placeholder = '输入事项内容…';
      topInputEl.setAttribute('aria-label', '新建事项');
    }

    tabTasksBtn.setAttribute('aria-selected', String(isTasks));
    tabNoteBtn.setAttribute('aria-selected', String(!isTasks));
    tasksPaneEl.hidden = !isTasks;
    notePaneEl.hidden = isTasks;
    renderGroups(force);
    renderNote();
    applyHeightLayout();
  }

  const onDocPointerDown = e => {
    if (addMenuOpen && !addWrapEl.contains(e.target)) { addMenuOpen = false; renderMenu(); }
  };
  const onDocKeyDown = e => {
    if (e.key === 'Escape' && addMenuOpen) { addMenuOpen = false; renderMenu(); }
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('keydown', onDocKeyDown, true);

  let mountRafId = 0;
  let layoutRafId = 0;
  function syncMount() {
    mountRafId = 0;
    if (disposed) return;
    const panel = document.querySelector('[data-testid="overview-panel"]');
    if (!panel) { if (rootEl.isConnected) rootEl.remove(); return; }
    ensureStyle();
    const host = findOverviewScrollHost(panel);
    if (host && rootEl.parentElement !== host) host.appendChild(rootEl);
    if (layoutRafId) cancelAnimationFrame(layoutRafId);
    layoutRafId = requestAnimationFrame(() => { layoutRafId = 0; applyHeightLayout(); });
  }

  const scheduleMount = () => {
    if (disposed || mountRafId) return;
    mountRafId = requestAnimationFrame(syncMount);
  };

  globalThis.__ptmodMemoReceive = next => {
    if (disposed) return;
    const normalized = normalizeIncoming(next);
    if (normalized.rev < state.rev) return;
    state = normalized;
    renderAll(false);
    scheduleMount();
  };

  globalThis.__ptmodMemoUpdate = next => {
    applyIncomingUpdate(next);
  };

  globalThis.__ptmodMemoReply = (reqId, raw) => {
    if (disposed) return;
    const hasStatus = Boolean(raw && typeof raw === 'object' && raw.status && typeof raw.status === 'object');
    const res = raw && typeof raw === 'object' && 'ok' in raw
      ? {
          ok: Boolean(raw.ok),
          code: raw.code || '',
          error: raw.error || '',
          state: raw.state ? normalizeIncoming(raw.state) : state,
          ...(hasStatus ? { status: raw.status } : {})
        }
      : { ok: true, code: '', error: '', state: normalizeIncoming(raw) };
    if (raw?.state && res.state && res.state.rev >= state.rev) {
      state = res.state;
      renderAll(false);
    }
    if (hasStatus) applyIncomingUpdate(raw.status);
    const resolve = pendingReplies.get(reqId);
    if (resolve) { pendingReplies.delete(reqId); resolve(res); }
  };

  const observer = new MutationObserver(mutations => {
    if (disposed) return;
    for (const m of mutations) {
      if (rootEl.contains(m.target)) continue;
      scheduleMount();
      break;
    }
  });
  observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

  ensureStyle();
  renderAll(true);
  renderUpdateUi();
  syncMount();
  void sendAction({ type: 'get' });

  globalThis.__ptmodMemoRuntime = {
    version: VERSION,
    getPendingNoteDraft() {
      return noteDirty && !noteComposing ? noteAreaEl.value : null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      if (mountRafId) { cancelAnimationFrame(mountRafId); mountRafId = 0; }
      if (layoutRafId) { cancelAnimationFrame(layoutRafId); layoutRafId = 0; }
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      document.removeEventListener('keydown', onDocKeyDown, true);
      if (noteSaveTimer) clearTimeout(noteSaveTimer);
      if (clearConfirmTimer) clearTimeout(clearConfirmTimer);
      if (armedDeleteTimer) clearTimeout(armedDeleteTimer);
      if (transientErrorTimer) clearTimeout(transientErrorTimer);
      if (upToDateTimer) clearTimeout(upToDateTimer);
      for (const resolve of pendingReplies.values()) {
        try { resolve({ ok: false, code: 'disposed', error: 'disposed', state }); } catch {}
      }
      pendingReplies.clear();
      rootEl.remove();
      document.getElementById(STYLE_ID)?.remove();
      delete globalThis.__ptmodMemoReceive;
      delete globalThis.__ptmodMemoUpdate;
      delete globalThis.__ptmodMemoReply;
      delete globalThis.__ptmodMemoRuntime;
    }
  };
})();
