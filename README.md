# Overview Memo (`agy-powertools-mods-memo`)

[中文](#中文说明) | [English](#english)

<table>
  <tr>
    <th width="50%">Dark Mode / 深色主题</th>
    <th width="50%">Light Mode / 浅色主题</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/images/preview-dark.png" alt="Overview Memo Dark Mode" width="320" /></td>
    <td align="center"><img src="docs/images/preview-light.png" alt="Overview Memo Light Mode" width="320" /></td>
  </tr>
</table>

---

## 中文说明

面向 Antigravity 2.0 的轻量级 **Agy Powertools 伴生插件**：在右侧「概览（Overview）」面板内挂载一个极简、可折叠、自适应高度的全局「清单 + 随手记」备忘录卡片，全窗口与多会话实时同步。

> **独立维护声明**：本插件为社区第三方独立维护项目，与 Agy Powertools 本体及 Antigravity 官方分离。安装前请审阅源码与下方权限说明。

### 主要功能
- **多清单与事项管理**：右上角 `+` 菜单新建「清单」或「事项」，支持清单拖拽 / `↑↓` 上下排序、独立折叠、双击改名、圆形勾选划掉、单条/整组纯文本复制、清理已完成。
- **随手记**：极简多行便签，支持中文输入法保护、自动防抖保存（带保存确认反馈）、复制全文与二次确认清空。
- **智能自适应高度**：默认随内容自然增高（上限 `580px`）；拖动底边可设最小高度（超出仍自动增高）或紧凑滚动高度，双击底边恢复纯自适应。
- **原生视觉融合**：复用原生 CSS 语义变量，自动适配浅色、深色与自定义 CSS 主题，遵循 `prefers-reduced-motion`。

### 运行环境
- **Node.js `>= 22.4.0`**（零第三方依赖，仅使用 Node 内置模块及全局 `fetch` / `WebSocket`）。
- **Antigravity 2.0 桌面端**（Windows / macOS / Linux 原生桌面，暂不支持 WSL 远端桥接），且已开启 `--remote-debugging-port=0`（与 Agy Powertools 共用）。

### 安装与卸载
```powershell
# Windows (PowerShell)
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
# 卸载（保留个人备忘数据；加 -RemoveData 可一并删除数据目录）
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

```sh
# macOS / Linux
sh ./install.sh
# 卸载（保留个人备忘数据；加 --remove-data 可一并删除数据目录）
sh ./uninstall.sh
```

也可直接在 Antigravity 插件管理页随时禁用或卸载；停用时插件会自动清理已注入的 DOM 与样式。

### 安全与运行时权限披露
- **无外部网络访问**：不连接任何外部域名。仅请求本机回环 `http://127.0.0.1:<port>/json/list`（`redirect: 'error'`、3 秒超时）及经严格校验的本机 `ws://<loopback>:<port>/devtools/page/<id>`；锁定初始 Hub 来源（origin），在导航开始、同文档路由切换或上下文销毁/清空时立即暂停接收与推送，并在校验与注入前后二次核对来源与主框架上下文身份。
- **注册组件**：仅注册 1 个无侧栏后台 Sidecar（`sidecars/memo/sidecar.json`，`has_web_ui: false`，`restart_policy: always`）；**不注册任何 MCP 服务器或 Hook**。
- **只读路径**：读取 Antigravity 本机 `DevToolsActivePort` 文件（Windows `%APPDATA%\Antigravity\DevToolsActivePort`、macOS `~/Library/Application Support/Antigravity/DevToolsActivePort`、Linux `${XDG_CONFIG_HOME:-~/.config}/Antigravity/DevToolsActivePort`，支持环境变量 `ANTIGRAVITY_CDP_PORT_FILE` / `AGY_BROWSER_ACTIVE_PORT_FILE` / `ANTIGRAVITY_USER_DATA_DIR` 覆盖）。
- **写入路径**：仅读写本插件私有目录 `~/.gemini/antigravity/plugin_data/agy-powertools-mods-memo/memo.json`（明文 JSON，原子替换、拒绝符号链接；若文件损坏则进入保护模式绝不静默覆盖，仅在用户主动点击「备份并重置」时生成同目录 `.corrupt.<timestamp>.bak` 备份）。
- **剪贴板写入**：仅在用户主动点击「复制」按钮时将对应纯文本写入系统剪贴板。
- **绝不触碰**：不修改 `app.asar` 或客户端安装文件，不修改 `agy-powertools/` 目录及配置，不读取系统钥匙串或 OAuth 凭据，不使用 `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval`，挂载根节点带有 `data-agy-ext-root="agy-powertools-mods-memo"` 隔离标识。

### 开发与测试
```sh
npm run check         # 语法校验
npm test              # 单元测试（存储原子性、损坏保护、CDP 回环与 WS 校验）
npm run pack:release  # 生成 dist/ 发布压缩包与 SHA256SUMS.txt
```

---

## English

A lightweight **Agy Powertools Companion Mod** for Antigravity 2.0 that mounts a collapsible, auto-growing global checklist and scratchpad memo card inside the right-hand **Overview** panel, synced live across all windows and conversations.

> **Independent Maintenance Notice**: This plugin is independently maintained by the community and is not affiliated with Google/Antigravity or Agy Powertools core. Please review the source code and permission disclosures below before installing.

### Features
- **Grouped Lists & Items**: Create lists and items from the compact `+` menu, reorder lists via drag-and-drop or `↑`/`↓` buttons, collapse per list, double-click inline rename/edit, circular checkmarks, single/list plain-text copy, and clear completed items.
- **Scratchpad**: Multi-line auto-saving scratchpad with IME composition protection, save-acknowledgment status, copy-all, and two-step clear confirmation.
- **Smart Auto-Grow & Resize**: Naturally grows with content up to `580px`; dragging the bottom grip downward sets a persisted minimum height (while continuing to auto-grow past it), dragging upward creates a compact scroll box, and double-clicking resets to pure auto-fit.
- **Native Theme Harmony**: Reuses semantic CSS variables for light, dark, and custom CSS themes, respecting `prefers-reduced-motion`.

### Requirements
- **Node.js `>= 22.4.0`** (zero third-party npm dependencies; uses built-in `fetch` and `WebSocket`).
- **Antigravity 2.0 Desktop** on native Windows, macOS, or Linux (WSL remote bridging is not currently supported) launched with `--remote-debugging-port=0` (shared with Agy Powertools).

### Install & Uninstall
```powershell
# Windows (PowerShell)
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1           # keeps memo data
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1 -RemoveData
```

```sh
# macOS / Linux
sh ./install.sh
sh ./uninstall.sh                # keeps memo data
sh ./uninstall.sh --remove-data
```

### Security & Runtime Disclosure
- **No External Network Access**: No outbound internet requests. Connects solely to loopback `http://127.0.0.1:<port>/json/list` (`redirect: 'error'`, 3s timeout) and strictly validated loopback `ws://<loopback>:<port>/devtools/page/<id>` endpoints. Pins the initial Hub origin, immediately suspends binding/push traffic on navigation start, within-document navigation, or context clear/destroy, and re-verifies origin and main-frame context identity before and after injection.
- **Registered Components**: Registers one headless Sidecar (`sidecars/memo/sidecar.json`, `has_web_ui: false`, `restart_policy: always`). Registers **no MCP servers** and **no Hooks**.
- **Read-Only Paths**: Reads Antigravity's local `DevToolsActivePort` file (`%APPDATA%\Antigravity\DevToolsActivePort` on Windows, `~/Library/Application Support/Antigravity/DevToolsActivePort` on macOS, `${XDG_CONFIG_HOME:-~/.config}/Antigravity/DevToolsActivePort` on Linux, or env overrides `ANTIGRAVITY_CDP_PORT_FILE` / `AGY_BROWSER_ACTIVE_PORT_FILE` / `ANTIGRAVITY_USER_DATA_DIR`).
- **Write Paths**: Writes strictly inside `~/.gemini/antigravity/plugin_data/agy-powertools-mods-memo/memo.json` (plain-text JSON, atomic writes with symlink checks; on JSON corruption it enters read-only protection instead of overwriting, creating `.corrupt.<timestamp>.bak` only upon explicit user reset).
- **Clipboard**: Writes plain text to the system clipboard only when the user clicks a Copy button.
- **Strict Boundaries**: Never modifies `app.asar`, Antigravity binaries, `agy-powertools` files, or OS keyrings/OAuth credentials. Uses safe DOM APIs only (`data-agy-ext-root="agy-powertools-mods-memo"`, no `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`eval`).

### Development & Verification
```sh
npm run check
npm test
npm run pack:release
```
