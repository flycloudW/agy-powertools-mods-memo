---
name: overview-memo
description: >-
  Read and maintain the user's cross-conversation global checklist and scratchpad
  in Antigravity's Overview Memo panel via a zero-dependency local CLI with live
  hot-sync. Use when the user asks to view, add, organize by project, check off,
  uncheck, clean up, or append scratchpad notes to their global Overview Memo todos.
---

# Overview Memo Global Todo & Scratchpad

Use the bundled local CLI (`bin/memo.mjs`, two directories above this `SKILL.md`) to read and update the user's global Overview Memo safely. Changes write atomically to `~/.gemini/antigravity/plugin_data/agy-powertools-mods-memo/memo.json` with cross-process locking and hot-sync immediately to all open Overview panels.

## Locating the CLI

Resolve `MEMO_CLI` relative to this `SKILL.md` (`../../bin/memo.mjs`):

- **Windows (PowerShell)**:
  ```powershell
  $MEMO_CLI = Join-Path $env:USERPROFILE '.gemini\config\plugins\agy-powertools-mods-memo\bin\memo.mjs'
  node $MEMO_CLI list --json
  ```
- **macOS / Linux**:
  ```sh
  MEMO_CLI="${HOME}/.gemini/config/plugins/agy-powertools-mods-memo/bin/memo.mjs"
  node "$MEMO_CLI" list --json
  ```

If you loaded this skill from a custom plugin root or repo checkout, replace the path with `<path-to-this-skill>/../../bin/memo.mjs`.

## Common Commands

```sh
# 1. Inspect current global checklists (and optional scratchpad)
node "$MEMO_CLI" list --json
node "$MEMO_CLI" list --pending --group "ProjectA" --json
node "$MEMO_CLI" list --with-note --json

# 2. Add an item idempotently under a project group (auto-creates group if needed)
node "$MEMO_CLI" add "Fix login redirect bug" --group "ProjectA" --create-group --dedupe --json

# 3. Mark an item done or undone idempotently (by item ID or exact text)
node "$MEMO_CLI" done "t_..." --json
node "$MEMO_CLI" done "Fix login redirect bug" --group "ProjectA" --json
node "$MEMO_CLI" undone "t_..." --json

# 4. Manage groups or clean completed items
node "$MEMO_CLI" group ensure "ProjectA" --json
node "$MEMO_CLI" edit "t_..." "Updated description" --json
node "$MEMO_CLI" clear-done --group "ProjectA" --json

# 5. Read or append to the global scratchpad note
node "$MEMO_CLI" note get --json
node "$MEMO_CLI" note-append "Staging URL: http://127.0.0.1:8080" --dedupe --json
```

## Safe Usage Guidelines

1. **Read before writing**: Run `list --json` first to reuse existing project group names/IDs and avoid duplicating or misnaming groups.
2. **Stay idempotent**: Prefer `--dedupe` on `add` / `note-append`, `--create-group` when filing under a project name, and `done` / `undone` with exact item IDs (`t_...`) rather than ambiguous text.
3. **Avoid shell-quoting issues**: For multi-line content or strings with quotes/symbols, pipe UTF-8 text into `--stdin` (e.g., `printf '%s' "$TEXT" | node "$MEMO_CLI" add --group "ProjectA" --dedupe --stdin --json`).
4. **Never hand-edit `memo.json`**: Always go through `bin/memo.mjs` so symlink checks, size bounds, atomic replacement, and `.memo.lock` coordination are preserved.
5. **Respect corruption protection**: If the CLI exits with `code: "store-corrupt"`, do not overwrite or delete `memo.json` — inform the user to inspect or reset it from the Overview panel banner.
