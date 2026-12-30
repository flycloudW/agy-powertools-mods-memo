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
- **外部热同步与防覆盖**：后台通过目录监听 + 哈希去重 + 兜底轮询实时同步外部对 `memo.json` 的原子更新并推送刷新右侧面板；界面写入前先同步磁盘最新状态并加同目录短锁（`.memo.lock`），防止人机并发修改互相覆盖；行内编辑时暂缓重绘不打断输入。
- **AI 联动轻量 CLI 与内置按需 Skill**：附带零依赖本地命令行工具（`bin/memo.mjs`）与按需加载的插件 Skill（`skills/overview-memo/SKILL.md`），不增加常驻 MCP 上下文开销，支持跨对话查看、按项目建组/去重添加、幂等勾选/取消与随手记追加。
- **新版本推送提醒与安全热更新**：默认每日静默检查 1 次 GitHub Releases（可在右上角 `+` 菜单一键关闭，零遥测）；发现新版后在卡片顶部弹出轻量更新条，仅在用户主动点击「立即更新」后下载官方 Release 压缩包，强制校验 `SHA256SUMS.txt`、纯 Node 内存解压拒绝符号链接与路径穿越、原地覆写并自动热重载（失败自动回滚，绝不触碰 `memo.json`）。
- **原生视觉融合**：复用原生 CSS 语义变量，自动适配浅色、深色与自定义 CSS 主题，遵循 `prefers-reduced-motion`。

### CLI 与 AI 代理联动（零 MCP 开销）
安装插件后，Antigravity 会按需自动发现内置 Skill `overview-memo`（零常驻 MCP 负担）。你也可以在终端或脚本中直接调用：
```sh
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs list --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs add "补充发布说明" --group "ProjectA" --create-group --dedupe --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs done "补充发布说明" --group "ProjectA" --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs undone "补充发布说明" --group "ProjectA" --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs note-append "回归验证通过" --dedupe --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs update check --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs update apply --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs update auto off --json
```
（支持 `--stdin` 传入多行或含特殊符号文本、`--file` / `AGY_MEMO_FILE` 指定路径，详细用法可运行 `--help`。）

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

也可直接在 Antigravity 插件管理页随时禁用或卸载；停用时插件会自动清理已注入的 DOM 与样式。升级新版本时直接覆盖重跑一次安装脚本即可，个人备忘数据位于独立的 `plugin_data/.../memo.json` 中不会被覆盖。

### 安全与运行时权限披露
- **受限网络访问（仅限本机回环 + 可关闭的 GitHub Releases 更新）**：
  - 备忘录同步与 UI 注入严格仅连接本机回环 `http://127.0.0.1:<port>/json/list`（`redirect: 'error'`、3 秒超时）及经严格校验的本机 `ws://<loopback>:<port>/devtools/page/<id>`；锁定初始 Hub 来源（origin），在导航开始、同文档路由切换或上下文销毁/清空时立即暂停接收与推送，并在校验与注入前后二次核对来源与主框架上下文身份。
  - 版本更新默认每 24 小时检查 1 次（可在右上角 `+` 菜单或 `update auto off` 一键关闭，关闭后全程零外网）；开启检查或用户主动点击「检查更新 / 立即更新」时，严格仅通过 HTTPS 访问 GitHub 官方域名（`github.com`、`api.github.com` 及 GitHub Release 资产 CDN），不发送任何本机或用户遥测信息；热更新仅在用户主动触发后执行，强制 `SHA256SUMS.txt` 指纹校验、纯 Node 安全解压（拒绝符号链接/路径穿越/超大归档）与失败自动回滚。
- **注册组件**：仅注册 1 个无侧栏后台 Sidecar（`sidecars/memo/sidecar.json`，`has_web_ui: false`，`restart_policy: always`）与 1 个按需渐进加载的 Skill（`skills/overview-memo/SKILL.md`，引导 AI 调用本地 `bin/memo.mjs`）；**不注册任何 MCP 服务器或 Hook**。
- **只读路径**：读取 Antigravity 本机 `DevToolsActivePort` 文件（Windows `%APPDATA%\Antigravity\DevToolsActivePort`、macOS `~/Library/Application Support/Antigravity/DevToolsActivePort`、Linux `${XDG_CONFIG_HOME:-~/.config}/Antigravity/DevToolsActivePort`，支持环境变量 `ANTIGRAVITY_CDP_PORT_FILE` / `AGY_BROWSER_ACTIVE_PORT_FILE` / `ANTIGRAVITY_USER_DATA_DIR` 覆盖）。
- **写入路径**：默认读写本插件私有目录 `~/.gemini/antigravity/plugin_data/agy-powertools-mods-memo/` 下的 `memo.json`、`update-state.json` 及短暂互斥锁/回滚目录（`.memo.lock`、`.update.lock`、`.ptmod-memo-backup-*`；明文 JSON，原子替换、拒绝符号链接；若 `memo.json` 损坏则进入保护模式绝不静默覆盖，CLI 亦拒绝写入，仅在用户主动点击「备份并重置」时生成同目录 `.corrupt.<timestamp>.bak` 备份）。仅在用户主动点击「立即更新」或运行 `update apply` 时，原地更新插件自身安装目录 `~/.gemini/config/plugins/agy-powertools-mods-memo/` 内的运行时文件。
- **剪贴板写入**：仅在用户主动点击「复制」按钮时将对应纯文本写入系统剪贴板。
- **绝不触碰**：不修改 `app.asar` 或客户端安装文件，不修改 `agy-powertools/` 目录及配置，不读取系统钥匙串或 OAuth 凭据，不使用 `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval`，挂载根节点带有 `data-agy-ext-root="agy-powertools-mods-memo"` 隔离标识。

### 开发与测试
```sh
npm run check         # 语法校验
npm test              # 单元测试（存储热同步与并发锁、CLI、热更新安全校验、CDP 来源锁定）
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
- **External Hot-Sync & Safe Concurrency**: Watches the `memo.json` directory with SHA-256 self-write suppression and lightweight polling fallback so external atomic updates immediately refresh all Overview panels. Syncs from disk and acquires a short exclusive `.memo.lock` before writes to prevent UI/CLI lost updates, while deferring list DOM rebuilds during active inline editing.
- **Lightweight CLI & On-Demand Skill**: Ships a zero-dependency CLI (`bin/memo.mjs`) and progressive-disclosure plugin Skill (`skills/overview-memo/SKILL.md`) with zero permanent MCP overhead for idempotent `list`, `add --create-group --dedupe`, `done`, `undone`, `clear-done`, and `note-append` operations.
- **Update Notifications & Verified Hot-Update**: Checks GitHub Releases once per 24 hours by default (toggleable off anytime in the `+` menu, zero telemetry). When a newer version is found, shows a compact in-card banner; only upon explicit user click ("立即更新" / `update apply`), downloads the official release tarball, enforces `SHA256SUMS.txt` digest verification, extracts in memory with pure-Node symlink/traversal rejection, syncs in place with automatic rollback on failure, and live-reloads while preserving `memo.json`.
- **Native Theme Harmony**: Reuses semantic CSS variables for light, dark, and custom CSS themes, respecting `prefers-reduced-motion`.

### CLI & AI Agent Integration (Zero MCP Overhead)
Installing the plugin automatically exposes the on-demand `overview-memo` Skill to Antigravity agents with no permanent MCP server overhead. You can also invoke the CLI directly from any shell or script:
```sh
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs list --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs add "Write release notes" --group "ProjectA" --create-group --dedupe --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs done "Write release notes" --group "ProjectA" --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs undone "Write release notes" --group "ProjectA" --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs note-append "Regression suite green" --dedupe --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs update check --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs update apply --json
node ~/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs update auto off --json
```
Supports `--stdin` for multi-line/special-character payloads and `--file` / `AGY_MEMO_FILE` for custom store paths (run `--help` for full usage).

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

To upgrade an existing installation, simply re-run the install script from the new release; your personal `memo.json` in `plugin_data/` is preserved untouched.

### Security & Runtime Disclosure
- **Restricted Network Access (Loopback CDP + Optional GitHub Releases Update)**:
  - Memo sync and UI injection connect strictly to loopback `http://127.0.0.1:<port>/json/list` (`redirect: 'error'`, 3s timeout) and strictly validated loopback `ws://<loopback>:<port>/devtools/page/<id>` endpoints, pinning initial Hub origin and suspending traffic on navigation/context changes.
  - Update checks run once per 24 hours by default (can be turned off anytime via the `+` menu or `update auto off` for strictly offline operation). When checking or applying updates, HTTPS requests are strictly restricted to official GitHub release hosts (`github.com`, `api.github.com`, and GitHub release asset CDNs) with zero machine/user telemetry. Hot-updates run **only** on explicit user confirmation, verify `SHA256SUMS.txt` with constant-time comparison, extract in memory rejecting symlinks/path traversal/oversized archives, and roll back automatically on write failure.
- **Registered Components**: Registers one headless Sidecar (`sidecars/memo/sidecar.json`, `has_web_ui: false`, `restart_policy: always`) and one progressive-disclosure Skill (`skills/overview-memo/SKILL.md`, guiding agents to run the local `bin/memo.mjs`). Registers **no MCP servers** and **no Hooks**.
- **Read-Only Paths**: Reads Antigravity's local `DevToolsActivePort` file (`%APPDATA%\Antigravity\DevToolsActivePort` on Windows, `~/Library/Application Support/Antigravity/DevToolsActivePort` on macOS, `${XDG_CONFIG_HOME:-~/.config}/Antigravity/DevToolsActivePort` on Linux, or env overrides `ANTIGRAVITY_CDP_PORT_FILE` / `AGY_BROWSER_ACTIVE_PORT_FILE` / `ANTIGRAVITY_USER_DATA_DIR`).
- **Write Paths**: Writes strictly inside `~/.gemini/antigravity/plugin_data/agy-powertools-mods-memo/` (`memo.json`, `update-state.json`, and transient `.memo.lock` / `.update.lock` / `.ptmod-memo-backup-*` rollback dirs; plain-text JSON, atomic writes with symlink checks; on JSON corruption the store enters read-only protection and the CLI refuses writes instead of overwriting, creating `.corrupt.<timestamp>.bak` only upon explicit user reset). Only when the user explicitly clicks update or runs `update apply`, updates runtime files in place inside `~/.gemini/config/plugins/agy-powertools-mods-memo/`.
- **Clipboard**: Writes plain text to the system clipboard only when the user clicks a Copy button.
- **Strict Boundaries**: Never modifies `app.asar`, Antigravity binaries, `agy-powertools` files, or OS keyrings/OAuth credentials. Uses safe DOM APIs only (`data-agy-ext-root="agy-powertools-mods-memo"`, no `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`eval`).

### Development & Verification
```sh
npm run check
npm test
npm run pack:release
```
