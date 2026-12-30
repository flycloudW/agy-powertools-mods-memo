import { readSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoStore, MAX_STORE_BYTES, resolveMemoFilePath } from './store.mjs';
import { createUpdater, resolveUpdateStatePath } from './updater.mjs';

const DEFAULT_PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const CLI_VERSION = '1.1.0';

const VALUE_FLAGS = new Set(['file', 'group', 'sep']);
const BOOL_FLAGS = new Set([
  'json',
  'help',
  'version',
  'pending',
  'done',
  'with-note',
  'create-group',
  'dedupe',
  'if-missing',
  'if-exists',
  'stdin'
]);
const SHORT_FLAGS = { h: 'help', v: 'version', g: 'group', f: 'file', j: 'json' };

export const USAGE_TEXT = [
  `Overview Memo CLI v${CLI_VERSION}`,
  '',
  'Usage: node bin/memo.mjs <command> [args] [options]',
  '',
  'Commands:',
  '  list [--group <id|title>] [--pending|--done] [--with-note]',
  '  add <text> [--group <id|title>] [--create-group] [--dedupe] [--stdin]',
  '  done <id|text> [--group <id|title>]',
  '  undone <id|text> [--group <id|title>]',
  '  edit <id|text> <text> [--group <id|title>] [--stdin]',
  '  delete|rm <id|text> [--group <id|title>] [--if-exists]',
  '  clear-done [--group <id|title>]',
  '  group list | group add <title> [--if-missing] | group ensure <title>',
  '  group rename <id|title> <new-title> | group delete <id|title> [--if-exists]',
  '  note get | note set <text> [--stdin] | note append <text> [--dedupe] [--sep <str>] [--stdin] | note clear',
  '  note-append <text> [--dedupe] [--sep <str>] [--stdin]',
  '  update status | update check | update apply | update auto <on|off>',
  '',
  'Global Options:',
  '  --json          Output structured JSON',
  '  --file <path>   Override memo.json path (or env AGY_MEMO_FILE)',
  '  --              End option parsing (for text starting with "-")',
  '  -h, --help      Show this help',
  '  -v, --version   Show CLI version'
].join('\n');

export function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i++) {
    const token = String(argv[i]);
    if (afterDoubleDash) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (token.startsWith('--') && token.length > 2) {
      const eq = token.indexOf('=');
      const rawName = eq >= 0 ? token.slice(2, eq) : token.slice(2);
      if (VALUE_FLAGS.has(rawName)) {
        if (eq >= 0) {
          flags[rawName] = token.slice(eq + 1);
        } else {
          if (i + 1 >= argv.length) return { error: `Missing value for --${rawName}` };
          flags[rawName] = String(argv[++i]);
        }
      } else if (BOOL_FLAGS.has(rawName)) {
        if (eq >= 0) return { error: `Flag --${rawName} does not take a value` };
        flags[rawName] = true;
      } else {
        return { error: `Unknown option: --${rawName}` };
      }
      continue;
    }
    if (token.startsWith('-') && token.length === 2 && SHORT_FLAGS[token[1]]) {
      const mapped = SHORT_FLAGS[token[1]];
      if (VALUE_FLAGS.has(mapped)) {
        if (i + 1 >= argv.length) return { error: `Missing value for ${token}` };
        flags[mapped] = String(argv[++i]);
      } else {
        flags[mapped] = true;
      }
      continue;
    }
    if (token.startsWith('-') && token.length > 1) {
      return { error: `Unknown option: ${token}` };
    }
    positionals.push(token);
  }
  return { positionals, flags, error: '' };
}

function normalizeInput(raw) {
  return typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trim() : '';
}

function decodeSeparator(raw) {
  if (typeof raw !== 'string') return '\n';
  return raw.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
}

function resolveGroupSelector(groups, selector) {
  const key = normalizeInput(selector);
  if (!key) return { ok: false, code: 'group-not-found', error: '未指定清单' };
  const byId = groups.find(g => g.id === key);
  if (byId) return { ok: true, group: byId };
  const byTitle = groups.filter(g => g.title === key);
  if (byTitle.length === 1) return { ok: true, group: byTitle[0] };
  if (byTitle.length > 1) {
    return {
      ok: false,
      code: 'ambiguous-group',
      error: `存在多个同名清单「${key}」，请改用清单 ID`,
      candidates: byTitle.map(g => ({ id: g.id, title: g.title }))
    };
  }
  return { ok: false, code: 'group-not-found', error: `未找到清单「${key}」` };
}

function resolveTaskSelector(groups, selector, { groupSelector = '', preferDone = null } = {}) {
  const key = normalizeInput(selector);
  if (!key) return { ok: false, code: 'item-not-found', error: '未指定事项' };

  let scopedGroups = groups;
  if (groupSelector) {
    const gRes = resolveGroupSelector(groups, groupSelector);
    if (!gRes.ok) return gRes;
    scopedGroups = [gRes.group];
  }

  for (const g of scopedGroups) {
    const byId = g.items.find(t => t.id === key);
    if (byId) return { ok: true, group: g, item: byId };
  }

  const allMatches = [];
  for (const g of scopedGroups) {
    for (const t of g.items) {
      if (t.text === key) allMatches.push({ group: g, item: t });
    }
  }
  if (!allMatches.length) {
    return { ok: false, code: 'item-not-found', error: `未找到事项「${key}」` };
  }
  if (typeof preferDone === 'boolean') {
    const preferred = allMatches.filter(m => m.item.done === preferDone);
    if (preferred.length === 1) return { ok: true, ...preferred[0] };
    if (preferred.length > 1) {
      return {
        ok: false,
        code: 'ambiguous-item',
        error: `存在多条同名事项「${key}」，请改用事项 ID 或指定 --group`,
        candidates: preferred.map(m => ({ id: m.item.id, groupId: m.group.id, groupTitle: m.group.title, done: m.item.done }))
      };
    }
    return { ok: true, ...allMatches[0] };
  }
  if (allMatches.length === 1) return { ok: true, ...allMatches[0] };
  return {
    ok: false,
    code: 'ambiguous-item',
    error: `存在多条同名事项「${key}」，请改用事项 ID 或指定 --group`,
    candidates: allMatches.map(m => ({ id: m.item.id, groupId: m.group.id, groupTitle: m.group.title, done: m.item.done }))
  };
}

function summarizeGroups(groups) {
  let pending = 0;
  let done = 0;
  for (const g of groups) {
    for (const t of g.items) {
      if (t.done) done++;
      else pending++;
    }
  }
  return { groups: groups.length, pending, done, total: pending + done };
}

function formatListHuman(groups, { note = null, summary, recoveryMode = false, recoveryError = '' }) {
  const lines = [];
  if (recoveryMode) lines.push(`[WARNING] Recovery mode active: ${recoveryError || 'memo.json is corrupt'}`);
  if (!groups.length) {
    lines.push('(暂无清单)');
  } else {
    for (const g of groups) {
      const gPending = g.items.filter(t => !t.done).length;
      lines.push(`[${g.title}] (${g.id}) — 待办 ${gPending}/${g.items.length}`);
      if (!g.items.length) {
        lines.push('  (空)');
      } else {
        for (const t of g.items) {
          lines.push(`  [${t.done ? 'x' : ' '}] ${t.text}  (${t.id})`);
        }
      }
    }
  }
  lines.push(`--- 合计: ${summary.groups} 个清单, 待办 ${summary.pending}, 已完成 ${summary.done}`);
  if (typeof note === 'string') {
    lines.push('--- 随手记 ---');
    lines.push(note || '(空)');
  }
  return lines.join('\n');
}

function makeReply({ ok, exitCode, jsonMode, payload, text }) {
  if (jsonMode) {
    return {
      exitCode,
      stdout: ok ? `${JSON.stringify({ ok: true, ...payload }, null, 2)}\n` : '',
      stderr: ok ? '' : `${JSON.stringify({ ok: false, ...payload }, null, 2)}\n`
    };
  }
  return {
    exitCode,
    stdout: ok ? `${text}\n` : '',
    stderr: ok ? '' : `${text}\n`
  };
}

const STDIN_CHUNK_BYTES = 16 * 1024;
const STDIN_SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function readBoundedStdin(fd = 0, maxBytes = MAX_STORE_BYTES) {
  const chunks = [];
  let total = 0;
  let eagainCount = 0;
  const buf = Buffer.allocUnsafe(STDIN_CHUNK_BYTES);
  while (true) {
    let bytesRead = 0;
    try {
      bytesRead = readSync(fd, buf, 0, buf.length, null);
      eagainCount = 0;
    } catch (err) {
      if (err?.code === 'EAGAIN' && eagainCount < 500) {
        eagainCount += 1;
        Atomics.wait(STDIN_SLEEP_BUF, 0, 0, 10);
        continue;
      }
      if (err?.code === 'EOF') break;
      throw err;
    }
    if (bytesRead === 0) break;
    total += bytesRead;
    if (total > maxBytes) {
      const err = new Error(`Stdin payload exceeds maximum allowed size (${maxBytes} bytes)`);
      err.code = 'limit-reached';
      throw err;
    }
    chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

function getTextPayload(args, flags, readStdinFn) {
  if (flags.stdin) {
    if (args.length > 0) return { error: 'Cannot combine positional text with --stdin', code: 'invalid-args', exitCode: 2 };
    try {
      const text = readStdinFn();
      if (Buffer.byteLength(text, 'utf8') > MAX_STORE_BYTES) {
        return { error: `Stdin payload exceeds maximum allowed size (${MAX_STORE_BYTES} bytes)`, code: 'limit-reached', exitCode: 1 };
      }
      return { text, error: '' };
    } catch (err) {
      return {
        error: err?.message || 'Failed to read stdin',
        code: err?.code === 'limit-reached' ? 'limit-reached' : 'stdin-error',
        exitCode: 1
      };
    }
  }
  if (!args.length) return { text: '', error: '' };
  return { text: args.join(' '), error: '' };
}

function handleList(store, flags, jsonMode) {
  if (flags.pending && flags.done) {
    return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Cannot combine --pending and --done' }, text: 'Error: Cannot combine --pending and --done' });
  }
  const state = store.applyAction({ type: 'get' }).state;
  let groups = state.groups;
  if (flags.group) {
    const resolved = resolveGroupSelector(state.groups, flags.group);
    if (!resolved.ok) {
      return makeReply({ ok: false, exitCode: 1, jsonMode, payload: resolved, text: `Error: ${resolved.error}` });
    }
    groups = [resolved.group];
  }
  const filtered = groups.map(g => ({
    ...g,
    items: flags.pending
      ? g.items.filter(t => !t.done)
      : flags.done
        ? g.items.filter(t => t.done)
        : g.items
  }));
  const summary = summarizeGroups(filtered);
  const payload = {
    filePath: store.filePath,
    rev: state.rev,
    updatedAt: state.updatedAt,
    recoveryMode: state.recoveryMode,
    recoveryError: state.recoveryError,
    summary,
    groups: filtered,
    ...(flags['with-note'] ? { note: state.note } : {})
  };
  return makeReply({
    ok: true,
    exitCode: 0,
    jsonMode,
    payload,
    text: formatListHuman(filtered, {
      note: flags['with-note'] ? state.note : null,
      summary,
      recoveryMode: state.recoveryMode,
      recoveryError: state.recoveryError
    })
  });
}

function handleGroup(store, args, flags, jsonMode) {
  const sub = args[0] || 'list';
  const rest = args.slice(1);
  if (sub === 'list') {
    const state = store.applyAction({ type: 'get' }).state;
    const groups = state.groups.map(g => ({
      id: g.id,
      title: g.title,
      collapsed: g.collapsed,
      pending: g.items.filter(t => !t.done).length,
      done: g.items.filter(t => t.done).length,
      total: g.items.length
    }));
    const lines = [];
    if (state.recoveryMode) lines.push(`[WARNING] Recovery mode active: ${state.recoveryError || 'memo.json is corrupt'}`);
    if (groups.length) {
      for (const g of groups) lines.push(`[${g.title}] (${g.id}) — 待办 ${g.pending}/${g.total}`);
    } else {
      lines.push('(暂无清单)');
    }
    return makeReply({
      ok: true,
      exitCode: 0,
      jsonMode,
      payload: { recoveryMode: state.recoveryMode, recoveryError: state.recoveryError, groups },
      text: lines.join('\n')
    });
  }
  if (sub === 'add' || sub === 'ensure') {
    const title = rest.join(' ').trim();
    if (!title) return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Missing group title' }, text: 'Error: Missing group title' });
    const type = sub === 'ensure' || flags['if-missing'] ? 'ensureGroup' : 'addGroup';
    const res = store.applyAction({ type, title });
    if (!res.ok) {
      return makeReply({
        ok: false,
        exitCode: 1,
        jsonMode,
        payload: { code: res.code, error: res.error, ...(res.candidates ? { candidates: res.candidates } : {}) },
        text: `Error: ${res.error}`
      });
    }
    const statusText = res.created ? `Created group [${res.group.title}] (${res.group.id})` : `Group already exists [${res.group.title}] (${res.group.id})`;
    return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { created: Boolean(res.created), group: res.group, rev: res.state.rev }, text: statusText });
  }
  if (sub === 'rename') {
    const [selector, ...titleParts] = rest;
    const title = titleParts.join(' ').trim();
    if (!selector || !title) return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Usage: group rename <id|title> <new-title>' }, text: 'Error: Usage: group rename <id|title> <new-title>' });
    const state = store.applyAction({ type: 'get' }).state;
    const resolved = resolveGroupSelector(state.groups, selector);
    if (!resolved.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: resolved, text: `Error: ${resolved.error}` });
    const res = store.applyAction({ type: 'renameGroup', groupId: resolved.group.id, title });
    if (!res.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
    const storedTitle = res.state.groups.find(g => g.id === resolved.group.id)?.title ?? title;
    return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { groupId: resolved.group.id, title: storedTitle, rev: res.state.rev }, text: `Renamed group (${resolved.group.id}) to [${storedTitle}]` });
  }
  if (sub === 'delete' || sub === 'rm') {
    const selector = rest.join(' ').trim();
    if (!selector) return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Missing group id or title' }, text: 'Error: Missing group id or title' });
    const state = store.applyAction({ type: 'get' }).state;
    const resolved = resolveGroupSelector(state.groups, selector);
    if (!resolved.ok) {
      if (flags['if-exists'] && resolved.code === 'group-not-found') {
        return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { deleted: false, rev: state.rev }, text: `Group not found (skipped): ${selector}` });
      }
      return makeReply({ ok: false, exitCode: 1, jsonMode, payload: resolved, text: `Error: ${resolved.error}` });
    }
    const res = store.applyAction({ type: 'deleteGroup', groupId: resolved.group.id });
    if (!res.ok) {
      if (flags['if-exists'] && res.code === 'group-not-found') {
        return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { deleted: false, rev: res.state.rev }, text: `Group not found (skipped): ${selector}` });
      }
      return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
    }
    return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { deleted: true, groupId: resolved.group.id, title: resolved.group.title, rev: res.state.rev }, text: `Deleted group [${resolved.group.title}] (${resolved.group.id})` });
  }
  return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: `Unknown group subcommand: ${sub}` }, text: `Error: Unknown group subcommand: ${sub}` });
}

function handleAdd(store, args, flags, jsonMode, readStdinFn) {
  const input = getTextPayload(args, flags, readStdinFn);
  if (input.error) return makeReply({ ok: false, exitCode: input.exitCode || 2, jsonMode, payload: { code: input.code || 'invalid-args', error: input.error }, text: `Error: ${input.error}` });
  const text = input.text.trim();
  if (!text) return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Missing task text' }, text: 'Error: Missing task text' });

  const action = { type: 'addTask', text, dedupe: Boolean(flags.dedupe) };
  if (flags.group) {
    const state = store.applyAction({ type: 'get' }).state;
    const byId = state.groups.find(g => g.id === flags.group.trim());
    if (byId) action.groupId = byId.id;
    else {
      action.groupTitle = flags.group.trim();
      action.createGroup = Boolean(flags['create-group']);
    }
  }
  const res = store.applyAction(action);
  if (!res.ok) {
    return makeReply({
      ok: false,
      exitCode: 1,
      jsonMode,
      payload: { code: res.code, error: res.error, ...(res.candidates ? { candidates: res.candidates } : {}) },
      text: `Error: ${res.error}`
    });
  }
  const verb = res.deduplicated ? 'Skipped duplicate' : 'Added';
  return makeReply({
    ok: true,
    exitCode: 0,
    jsonMode,
    payload: {
      created: Boolean(res.created),
      deduplicated: Boolean(res.deduplicated),
      groupCreated: Boolean(res.groupCreated),
      groupId: res.groupId,
      item: res.item,
      rev: res.state.rev
    },
    text: `${verb}: [${res.item.done ? 'x' : ' '}] ${res.item.text} (${res.item.id}) in ${res.groupId}`
  });
}

function handleSetDone(store, args, flags, jsonMode, done) {
  const selector = args.join(' ').trim();
  if (!selector) {
    return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: `Usage: ${done ? 'done' : 'undone'} <id|text> [--group <id|title>]` }, text: `Error: Missing task id or text` });
  }
  const state = store.applyAction({ type: 'get' }).state;
  const resolved = resolveTaskSelector(state.groups, selector, {
    groupSelector: flags.group || '',
    preferDone: !done
  });
  if (!resolved.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: resolved, text: `Error: ${resolved.error}` });
  const res = store.applyAction({ type: 'setTaskDone', groupId: resolved.group.id, id: resolved.item.id, done });
  if (!res.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
  const label = done ? 'done' : 'pending';
  const note = res.changed ? `Marked ${label}` : `Already ${label}`;
  return makeReply({
    ok: true,
    exitCode: 0,
    jsonMode,
    payload: { changed: Boolean(res.changed), groupId: res.groupId, item: res.item, rev: res.state.rev },
    text: `${note}: ${res.item.text} (${res.item.id})`
  });
}

function handleEdit(store, args, flags, jsonMode, readStdinFn) {
  const [selector, ...textParts] = args;
  if (!selector) return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Usage: edit <id|text> <text> [--group <id|title>] [--stdin]' }, text: 'Error: Missing task id' });
  const input = getTextPayload(textParts, flags, readStdinFn);
  if (input.error) return makeReply({ ok: false, exitCode: input.exitCode || 2, jsonMode, payload: { code: input.code || 'invalid-args', error: input.error }, text: `Error: ${input.error}` });
  const text = input.text.trim();
  if (!text) return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Missing new task text' }, text: 'Error: Missing new task text' });
  const state = store.applyAction({ type: 'get' }).state;
  const resolved = resolveTaskSelector(state.groups, selector, { groupSelector: flags.group || '' });
  if (!resolved.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: resolved, text: `Error: ${resolved.error}` });
  const res = store.applyAction({ type: 'editTask', groupId: resolved.group.id, id: resolved.item.id, text });
  if (!res.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
  const storedGroup = res.state.groups.find(g => g.id === resolved.group.id);
  const storedText = storedGroup?.items.find(t => t.id === resolved.item.id)?.text ?? text;
  return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { groupId: resolved.group.id, id: resolved.item.id, text: storedText, rev: res.state.rev }, text: `Updated (${resolved.item.id}): ${storedText}` });
}

function handleDelete(store, args, flags, jsonMode) {
  const selector = args.join(' ').trim();
  if (!selector) return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Usage: delete <id|text> [--group <id|title>] [--if-exists]' }, text: 'Error: Missing task id or text' });
  const state = store.applyAction({ type: 'get' }).state;
  const resolved = resolveTaskSelector(state.groups, selector, { groupSelector: flags.group || '' });
  if (!resolved.ok) {
    if (flags['if-exists'] && (resolved.code === 'item-not-found' || resolved.code === 'group-not-found')) {
      return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { deleted: false, rev: state.rev }, text: `Task not found (skipped): ${selector}` });
    }
    return makeReply({ ok: false, exitCode: 1, jsonMode, payload: resolved, text: `Error: ${resolved.error}` });
  }
  const res = store.applyAction({ type: 'deleteTask', groupId: resolved.group.id, id: resolved.item.id });
  if (!res.ok) {
    if (flags['if-exists'] && (res.code === 'group-not-found' || res.code === 'item-not-found')) {
      return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { deleted: false, rev: res.state.rev }, text: `Task not found (skipped): ${selector}` });
    }
    return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
  }
  const deleted = Boolean(res.deleted);
  const text = deleted
    ? `Deleted: ${resolved.item.text} (${resolved.item.id})`
    : `Task already removed: ${resolved.item.text} (${resolved.item.id})`;
  return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { deleted, groupId: resolved.group.id, id: resolved.item.id, rev: res.state.rev }, text });
}

function handleClearDone(store, flags, jsonMode) {
  const action = { type: 'clearCompleted' };
  if (flags.group) {
    const state = store.applyAction({ type: 'get' }).state;
    const resolved = resolveGroupSelector(state.groups, flags.group);
    if (!resolved.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: resolved, text: `Error: ${resolved.error}` });
    action.groupId = resolved.group.id;
  }
  const res = store.applyAction(action);
  if (!res.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
  return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { removed: res.removed || 0, rev: res.state.rev }, text: `Cleared ${res.removed || 0} completed item(s)` });
}

function handleNote(store, args, flags, jsonMode, readStdinFn) {
  const sub = args[0] || 'get';
  const rest = args.slice(1);
  if (sub === 'get') {
    const state = store.applyAction({ type: 'get' }).state;
    const body = state.note || '(空)';
    const text = state.recoveryMode
      ? `[WARNING] Recovery mode active: ${state.recoveryError || 'memo.json is corrupt'}\n${body}`
      : body;
    return makeReply({
      ok: true,
      exitCode: 0,
      jsonMode,
      payload: { note: state.note, length: state.note.length, rev: state.rev, recoveryMode: state.recoveryMode, recoveryError: state.recoveryError },
      text
    });
  }
  if (sub === 'clear') {
    const res = store.applyAction({ type: 'setNote', note: '' });
    if (!res.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
    return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { changed: Boolean(res.changed), length: 0, rev: res.state.rev }, text: res.changed ? 'Cleared note' : 'Note already empty' });
  }
  if (sub === 'set') {
    const input = getTextPayload(rest, flags, readStdinFn);
    if (input.error) return makeReply({ ok: false, exitCode: input.exitCode || 2, jsonMode, payload: { code: input.code || 'invalid-args', error: input.error }, text: `Error: ${input.error}` });
    if (!flags.stdin && rest.length === 0) {
      return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Missing note text (use "note clear" to empty)' }, text: 'Error: Missing note text (use "note clear" to empty)' });
    }
    const res = store.applyAction({ type: 'setNote', note: input.text });
    if (!res.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
    return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { changed: Boolean(res.changed), length: res.state.note.length, rev: res.state.rev }, text: `Saved note (${res.state.note.length} chars)` });
  }
  if (sub === 'append') {
    const input = getTextPayload(rest, flags, readStdinFn);
    if (input.error) return makeReply({ ok: false, exitCode: input.exitCode || 2, jsonMode, payload: { code: input.code || 'invalid-args', error: input.error }, text: `Error: ${input.error}` });
    if (!input.text.trim()) {
      return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Missing text to append' }, text: 'Error: Missing text to append' });
    }
    const res = store.applyAction({
      type: 'appendNote',
      text: input.text,
      separator: flags.sep !== undefined ? decodeSeparator(flags.sep) : '\n',
      dedupe: Boolean(flags.dedupe)
    });
    if (!res.ok) return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error }, text: `Error: ${res.error}` });
    const msg = res.deduplicated ? 'Skipped duplicate note entry' : `Appended to note (${res.state.note.length} chars)`;
    return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { changed: Boolean(res.changed), deduplicated: Boolean(res.deduplicated), length: res.state.note.length, rev: res.state.rev }, text: msg });
  }
  return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: `Unknown note subcommand: ${sub}` }, text: `Error: Unknown note subcommand: ${sub}` });
}

function isWriteCommand(cmd, args) {
  if (cmd === 'list') return false;
  if (cmd === 'group') return (args[0] || 'list') !== 'list';
  if (cmd === 'note') return (args[0] || 'get') !== 'get';
  return true;
}

export function runCli(
  argv,
  {
    env = process.env,
    stdinText = null,
    readStdinFn = () => (typeof stdinText === 'string' ? stdinText : readBoundedStdin()),
    filePathOverride = ''
  } = {}
) {
  const parsed = parseCliArgs(argv);
  const stopIdx = argv.indexOf('--');
  const flagScan = stopIdx >= 0 ? argv.slice(0, stopIdx) : argv;
  const jsonMode = Boolean(parsed.flags?.json || flagScan.includes('--json') || flagScan.includes('-j'));
  if (parsed.error) {
    return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: parsed.error }, text: `Error: ${parsed.error}` });
  }
  const { positionals, flags } = parsed;
  if (flags.file !== undefined && !flags.file.trim()) {
    return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: '--file requires a non-empty path' }, text: 'Error: --file requires a non-empty path' });
  }
  if (flags.group !== undefined && !flags.group.trim()) {
    return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: '--group requires a non-empty group id or title' }, text: 'Error: --group requires a non-empty group id or title' });
  }
  if (flags.version) {
    return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { version: CLI_VERSION }, text: CLI_VERSION });
  }
  if (flags.help || positionals.length === 0) {
    return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { version: CLI_VERSION, usage: USAGE_TEXT }, text: USAGE_TEXT });
  }

  const [cmd, ...rest] = positionals;
  const envFile = typeof env?.AGY_MEMO_FILE === 'string' ? env.AGY_MEMO_FILE.trim() : '';
  const filePath = filePathOverride || flags.file?.trim() || envFile || resolveMemoFilePath();
  const store = createMemoStore({ filePath });
  const knownCommands = new Set(['list', 'group', 'add', 'done', 'undone', 'edit', 'delete', 'rm', 'clear-done', 'note', 'note-append']);
  if (!knownCommands.has(cmd)) {
    return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'unknown-command', error: `Unknown command: ${cmd}` }, text: `Error: Unknown command: ${cmd}\nRun with --help for usage.` });
  }

  const initialState = store.getState();
  if (initialState.recoveryMode && isWriteCommand(cmd, rest)) {
    const errMsg = initialState.recoveryError || '数据文件损坏，已保护原文件暂停写入（请在 Overview 面板检查或备份重置）';
    return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: 'store-corrupt', error: errMsg, filePath }, text: `Error: ${errMsg}` });
  }

  switch (cmd) {
    case 'list': return handleList(store, flags, jsonMode);
    case 'group': return handleGroup(store, rest, flags, jsonMode);
    case 'add': return handleAdd(store, rest, flags, jsonMode, readStdinFn);
    case 'done': return handleSetDone(store, rest, flags, jsonMode, true);
    case 'undone': return handleSetDone(store, rest, flags, jsonMode, false);
    case 'edit': return handleEdit(store, rest, flags, jsonMode, readStdinFn);
    case 'delete':
    case 'rm': return handleDelete(store, rest, flags, jsonMode);
    case 'clear-done': return handleClearDone(store, flags, jsonMode);
    case 'note': return handleNote(store, rest, flags, jsonMode, readStdinFn);
    case 'note-append': return handleNote(store, ['append', ...rest], flags, jsonMode, readStdinFn);
    default: return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'unknown-command', error: `Unknown command: ${cmd}` }, text: `Error: Unknown command: ${cmd}` });
  }
}

async function handleUpdateCli(args, jsonMode, { pluginRoot = DEFAULT_PLUGIN_ROOT, statePath = resolveUpdateStatePath(), updaterOptions = {} } = {}) {
  const sub = args[0] || 'status';
  const updater = createUpdater({ pluginRoot, statePath, ...updaterOptions });
  try {
    if (sub === 'status') {
      const status = updater.getStatus();
      const text = status.updateAvailable
        ? `Current: v${status.currentVersion}, Latest: v${status.latestVersion} (auto-check: ${status.autoCheck ? 'on' : 'off'})`
        : `Current: v${status.currentVersion} (up to date; auto-check: ${status.autoCheck ? 'on' : 'off'})`;
      return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { status }, text });
    }
    if (sub === 'check') {
      const res = await updater.checkForUpdates({ manual: true });
      if (!res.ok) {
        return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error, status: res.status }, text: `Error: ${res.error}` });
      }
      const st = res.status;
      const text = st.updateAvailable
        ? `Update available: v${st.currentVersion} -> v${st.latestVersion}${st.releaseUrl ? ` (${st.releaseUrl})` : ''}`
        : `Already up to date (v${st.currentVersion})`;
      return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { status: st }, text });
    }
    if (sub === 'apply') {
      const res = await updater.applyUpdate();
      if (!res.ok) {
        return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error, status: res.status }, text: `Error: ${res.error}` });
      }
      const text = res.updated
        ? `Updated Overview Memo: v${res.fromVersion} -> v${res.toVersion} (restart plugin/sidecar if not auto-reloaded)`
        : `Already up to date (v${res.status.currentVersion})`;
      return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { updated: Boolean(res.updated), fromVersion: res.fromVersion, toVersion: res.toVersion, status: res.status }, text });
    }
    if (sub === 'auto') {
      const val = (args[1] || '').trim().toLowerCase();
      if (val !== 'on' && val !== 'off') {
        return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: 'Usage: update auto <on|off>' }, text: 'Error: Usage: update auto <on|off>' });
      }
      const res = await updater.handleAction({ type: 'update.setAutoCheck', enabled: val === 'on' });
      if (!res.ok) {
        return makeReply({ ok: false, exitCode: 1, jsonMode, payload: { code: res.code, error: res.error, status: res.status }, text: `Error: ${res.error}` });
      }
      return makeReply({ ok: true, exitCode: 0, jsonMode, payload: { status: res.status }, text: `Auto update check set to ${val}` });
    }
    return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: `Unknown update subcommand: ${sub}` }, text: `Error: Unknown update subcommand: ${sub}` });
  } finally {
    updater.stop();
  }
}

export async function runCliAsync(argv, options = {}) {
  const parsed = parseCliArgs(argv);
  const stopIdx = argv.indexOf('--');
  const flagScan = stopIdx >= 0 ? argv.slice(0, stopIdx) : argv;
  const jsonMode = Boolean(parsed.flags?.json || flagScan.includes('--json') || flagScan.includes('-j'));
  if (!parsed.error && !parsed.flags.help && !parsed.flags.version && parsed.positionals[0] === 'update') {
    if (parsed.flags.file !== undefined && !parsed.flags.file.trim()) {
      return makeReply({ ok: false, exitCode: 2, jsonMode, payload: { code: 'invalid-args', error: '--file requires a non-empty path' }, text: 'Error: --file requires a non-empty path' });
    }
    return handleUpdateCli(parsed.positionals.slice(1), jsonMode, options);
  }
  return runCli(argv, options);
}
