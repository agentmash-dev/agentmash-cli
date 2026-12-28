// AgentMash's usage ledger: what each agent session used, in tokens, written
// down on this machine as it happens, so `npx agentmash wrapped` can count a
// whole year. The agents keep their own history for a while only: Claude Code
// deletes a session's transcript after cleanupPeriodDays (30 by default),
// Codex its rollouts, Gemini CLI its chats, and once they are gone nothing can
// count them again. stop.mjs (at the end of every turn) and session_end.mjs
// call recordUsage, which reads what the session's own transcript gained since
// the last call and appends one line here.
//
//   ~/.agentmash/usage.jsonl (under AGENTMASH_HOME when set), a line a write:
//
//   {"v":1,"agent":"claude-code","session":"…","day":"2026-12-06",
//    "first":<ms>,"last":<ms>,"model":"claude-…",
//    "tokens":{"input":…,"output":…,"cacheWrite":…,"cacheRead":…,"reasoning":…},
//    "marks":[[<quarter hour, ms>,"<model>",input,output,cacheWrite,cacheRead,reasoning],…]}
//
// agent is wrapped's id for it (claude-code, codex, gemini); session the id
// the agent writes into its own transcript, the one wrapped counts by; day the
// local date of the first event; first and last the session's first and latest
// counted event; model the one it used most; tokens its totals so far, in
// wrapped's five parts; marks the quarter hours its counts fell in, per model:
// only those that changed since the session's line before, each with its whole
// count so far. A reader keeps, per session, quarter hour and model, the
// largest count any line gives (cli/wrapped/sources/ledger.mjs), so a line
// written twice, or a stale copy of one, changes nothing: the newest numbers of
// a session win.
//
// Counts only. A transcript is read the way wrapped reads it (claude.mjs,
// codex.mjs and gemini.mjs in cli/wrapped/sources): Claude Code's by jumping
// between `"usage":{` matches, Codex's token_count lines, Gemini's token
// fields; a line's text never outlives its parse. No prompt, reply, path or
// file name goes into the ledger, and nothing here or anywhere else sends it.
//
// It never slows or fails a session: a call reads at most READ_BUDGET_BYTES
// (a long history is caught up over the next turns), a transcript is read only
// inside the agent's own folder, and anything that goes wrong is swallowed.
// AGENTMASH_DISABLE=1, or AGENTMASH_USAGE_LEDGER=0, in the environment or the
// project's .env files as for every other setting, keeps no ledger at all.
//
// What a call has read is kept per session in the temp folder, beside the
// other hooks' session files (lib.mjs, sessionDir), so session_end's
// clearSessionCache takes it away with them. Lost or cleared, the next call
// counts the transcript again from its start, and the largest-count rule
// keeps that from counting anything twice.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LEDGER_VERSION = 1;
/** A mark's span: every time zone is a whole number of quarter hours from UTC, so a mark is in one local hour. */
export const QUARTER_MS = 15 * 60_000;
/** The most one call reads, across the session's files. */
export const READ_BUDGET_BYTES = 16 * 1024 * 1024;
/** Past this the ledger takes no more lines: a guard against a fault filling the disk, years away for anyone. */
const LEDGER_CEILING_BYTES = 256 * 1024 * 1024;
/** A Gemini CLI chat is read whole every time; one bigger than this is not read (wrapped's detect draws the same line). */
const GEMINI_MAX_BYTES = 64 * 1024 * 1024;
/**
 * Message keys kept between calls, at most: every one the session has, as a
 * short hash, since a resumed session can write its whole history into its
 * transcript again (2,600 lines on from the first copy, on the machine this
 * was built on; the longest session there had 3,643 messages).
 */
const SEEN_KEEP = 20_000;
/** Subagent transcripts read for one session, at most. */
const MAX_FILES = 1000;
const PARTS = ['input', 'output', 'cacheWrite', 'cacheRead', 'reasoning'];
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const USAGE = Buffer.from('"usage":{');
const EMPTY = Buffer.alloc(0);
const SWITCH_OFF = new Set(['0', 'false', 'off', 'no']);

/** A file shrank under us: it was cut or replaced, so the session is counted again from the start. */
class Restart extends Error {}

const word = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

const SWITCHES = ['AGENTMASH_DISABLE', 'AGENTMASH_USAGE_LEDGER'];

/**
 * The two switches, as lib.mjs's loadConfig finds a setting: the environment
 * first, then the project's .env, then its .claude/agentmash/.env (a quoted
 * value is what is between the quotes; an unquoted one ends at a comment).
 */
function switchesFor(env, projectDir) {
  const vars = Object.fromEntries(SWITCHES.map((name) => [name, env[name]]));
  if (!projectDir) return vars;
  for (const file of [path.join(projectDir, '.env'), path.join(projectDir, '.claude', 'agentmash', '.env')]) {
    if (SWITCHES.every((name) => vars[name] !== undefined)) break;
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m || !SWITCHES.includes(m[1]) || vars[m[1]] !== undefined) continue;
      const quoted = m[2].match(/^(['"])(.*?)\1(?:\s+#.*)?$/);
      vars[m[1]] = quoted ? quoted[2] : m[2].replace(/\s+#.*$/, '');
    }
  }
  return vars;
}

/**
 * Whether the ledger is kept: not when AgentMash is switched off, as
 * loadConfig's `disabled` reads AGENTMASH_DISABLE, or the ledger alone is.
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [projectDir] whose .env files are read after the environment
 */
export function ledgerOn(env = process.env, projectDir = '') {
  const vars = switchesFor(env, projectDir);
  const disable = word(vars.AGENTMASH_DISABLE);
  if (disable && !SWITCH_OFF.has(disable)) return false;
  return !SWITCH_OFF.has(word(vars.AGENTMASH_USAGE_LEDGER));
}

/** ~/.agentmash/usage.jsonl, or under AGENTMASH_HOME. */
export function ledgerPath(env = process.env, home = os.homedir()) {
  return path.join(env.AGENTMASH_HOME || home, '.agentmash', 'usage.jsonl');
}

/** wrapped's id for the agent a hook runs for (--client, null for Claude Code), or null for one whose history wrapped does not read. */
export function agentOf(client) {
  if (!client) return 'claude-code';
  return client === 'codex' || client === 'gemini' ? client : null;
}

/**
 * Where each agent keeps its transcripts, as wrapped looks for them
 * (cli/wrapped/paths.mjs): a path a payload names is read only inside one.
 */
export function transcriptRoots(agent, env = process.env, home = os.homedir()) {
  if (agent === 'claude-code') {
    const extra = (env.CLAUDE_CONFIG_DIR ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return [
      path.join(home, '.claude', 'projects'),
      path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'claude', 'projects'),
      ...extra.map((dir) => path.join(dir, 'projects')),
    ];
  }
  if (agent === 'codex') {
    const codexHome = env.CODEX_HOME || path.join(home, '.codex');
    return [path.join(codexHome, 'sessions'), path.join(codexHome, 'archived_sessions')];
  }
  if (agent === 'gemini') return [path.join(home, '.gemini', 'tmp')];
  return [];
}

const inside = (roots, file) => {
  const f = path.resolve(file);
  return roots.some((root) => f.startsWith(path.resolve(root) + path.sep));
};

/**
 * Read what the session's transcript gained since the last call and append
 * the session's counts to the ledger. `input` is the hook's payload as Claude
 * Code names it (session_id, transcript_path); `client` the agent --client
 * names, null for Claude Code. Returns the line written, or null when there
 * was nothing new, nothing to read, or anything went wrong. Never throws.
 * @param {any} input
 * @param {{ client?: string | null, env?: Record<string, string | undefined>, home?: string, scratch?: string, budget?: number }} [opts]
 *   budget: the most this call reads (tests make it small)
 */
export function recordUsage(
  input,
  { client = null, env = process.env, home = os.homedir(), scratch = path.join(os.tmpdir(), 'agentmash'), budget = READ_BUDGET_BYTES } = {}
) {
  try {
    const projectDir = env.CLAUDE_PROJECT_DIR || (typeof input?.cwd === 'string' && path.isAbsolute(input.cwd) ? input.cwd : '');
    if (!ledgerOn(env, projectDir)) return null;
    const agent = agentOf(client);
    const transcript = typeof input?.transcript_path === 'string' ? input.transcript_path : '';
    const sessionId = typeof input?.session_id === 'string' ? input.session_id.trim() : '';
    if (!agent || !transcript || !path.isAbsolute(transcript) || !SAFE_ID.test(sessionId)) return null;
    if (!inside(transcriptRoots(agent, env, home), transcript)) return null;
    // the same folder lib.mjs's sessionDir names, so session_end clears it with the rest
    const stateFile = path.join(scratch, `${sessionId.replace(/[^A-Za-z0-9._-]/g, '_')}.d`, 'usage.json');
    let state = readState(stateFile, agent, transcript, sessionId);
    let dirty;
    try {
      dirty = READERS[agent](state, transcript, sessionId, budget);
    } catch (err) {
      if (!(err instanceof Restart)) throw err;
      state = freshState(agent, transcript, sessionId);
      dirty = READERS[agent](state, transcript, sessionId, budget);
    }
    let line = null;
    if (dirty.size > 0 && state.session) {
      line = lineOf(state, agent, dirty);
      // not written: the read is not kept either, so the next call writes these marks again
      if (!appendLine(ledgerPath(env, home), line)) return null;
    }
    writeState(stateFile, state);
    return line;
  } catch {
    return null;
  }
}

// ── what a call has read ────────────────────────────────────────────────────

function freshState(agent, transcript, sessionId) {
  return { v: LEDGER_VERSION, agent, transcript, session: agent === 'claude-code' ? sessionId : '', files: {}, seen: [], marks: {}, first: 0, last: 0 };
}

function readState(file, agent, transcript, sessionId) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    // another agent's, or another transcript's: what it read says nothing about this one
    if (s?.v === LEDGER_VERSION && s.agent === agent && s.transcript === transcript && s.files && s.marks) return s;
  } catch {
    // none yet, or unreadable: start from the top
  }
  return freshState(agent, transcript, sessionId);
}

/** Whole or not at all, through a temporary file and a rename. */
function writeState(file, state) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  } catch {
    // the next call reads the transcript again from where the last kept state says
  }
}

/**
 * The whole lines a file gained since the state's offset for it, at most
 * `budget` bytes read; the offset moves past them. A line longer than `full`,
 * a whole call's budget, is passed over (no line that carries usage is ever
 * that long); a line still being written, or cut by what is left of the
 * budget, waits for the next call. Null when there is nothing new.
 */
function readNew(state, file, budget, key = file, full = budget) {
  const at = state.files[key] ?? { offset: 0 };
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    return null;
  }
  if (size < at.offset) throw new Restart();
  const want = Math.min(size - at.offset, budget);
  if (want <= 0) return null;
  let buf = Buffer.allocUnsafe(want);
  const fd = fs.openSync(file, 'r');
  let n;
  try {
    n = fs.readSync(fd, buf, 0, want, at.offset);
  } finally {
    fs.closeSync(fd);
  }
  buf = buf.subarray(0, n);
  let start = 0;
  if (at.skip) {
    const nl = buf.indexOf(10);
    if (nl === -1) {
      state.files[key] = { offset: at.offset + n, skip: true };
      return { buf: EMPTY, read: n };
    }
    start = nl + 1;
  }
  const end = buf.lastIndexOf(10) + 1;
  if (end <= start) {
    // read from the start of a line, a whole call's worth, and still no end to it: a line to pass over
    if (start === 0 && n >= full) state.files[key] = { offset: at.offset + n, skip: true };
    else if (start > 0) state.files[key] = { offset: at.offset + start };
    return { buf: EMPTY, read: n };
  }
  state.files[key] = { offset: at.offset + end };
  return { buf: buf.subarray(start, end), read: n };
}

/** A count at time t for `model`, into its quarter hour; the key goes into `dirty`. */
function addMark(state, t, model, parts, dirty) {
  const q = Math.floor(t / QUARTER_MS) * QUARTER_MS;
  const key = `${q}|${model}`;
  const mark = (state.marks[key] ??= [0, 0, 0, 0, 0]);
  PARTS.forEach((p, i) => (mark[i] += parts[p]));
  dirty.add(key);
  state.first = state.first ? Math.min(state.first, t) : t;
  state.last = Math.max(state.last || 0, t);
}

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const sumOf = (parts) => PARTS.reduce((s, p) => s + parts[p], 0);

// ── Claude Code ─────────────────────────────────────────────────────────────
//
// The session's transcript and its subagents' (<session>/subagents/**.jsonl,
// workflows' included), the lines whose sessionId is this session's: a
// resumed or forked session's file carries copies of another session's lines
// under that session's id, which that session's own hooks count.

/** Anthropic usage -> the five parts, as cli/wrapped/sources/claude.mjs partsOf does. */
export function claudeParts(u) {
  const iterations = Array.isArray(u.iterations) && u.iterations.length > 1 ? u.iterations : null;
  let input = 0;
  let output = 0;
  let cacheWrite = 0;
  let cacheRead = 0;
  for (const x of iterations ?? [u]) {
    input += num(x.input_tokens);
    output += num(x.output_tokens);
    cacheWrite += num(x.cache_creation_input_tokens);
    cacheRead += num(x.cache_read_input_tokens);
  }
  const reasoning = Math.min(output, num(u.output_tokens_details?.thinking_tokens));
  return { input, output: output - reasoning, cacheWrite, cacheRead, reasoning };
}

function subagentFiles(transcript, sessionId) {
  const dir = path.dirname(transcript);
  const out = [];
  for (const name of new Set([path.basename(transcript, '.jsonl'), sessionId])) walk(path.join(dir, name, 'subagents'), out, 0);
  return out.sort();
}

function walk(dir, out, depth) {
  if (depth > 3 || out.length >= MAX_FILES) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= MAX_FILES) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out, depth + 1);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
}

/** message.id + requestId as 60 bits of its sha1: the state stays small however long the session. */
const shortKey = (key) => createHash('sha1').update(key).digest('base64').slice(0, 10);

function readClaude(state, transcript, sessionId, budget) {
  const dirty = new Set();
  const seen = new Set(state.seen);
  const dir = path.dirname(transcript);
  let left = budget;
  for (const file of [transcript, ...subagentFiles(transcript, sessionId)]) {
    if (left <= 0) break;
    const got = readNew(state, file, left, path.relative(dir, file), budget);
    if (!got) continue;
    left -= got.read;
    scanClaude(got.buf, sessionId, seen, (t, model, parts) => addMark(state, t, model, parts, dirty));
  }
  state.seen = [...seen].slice(-SEEN_KEEP);
  return dirty;
}

/** Each assistant usage of `sessionId` in whole lines, once per message.id + requestId, as wrapped's scan counts them. */
function scanClaude(buf, sessionId, seen, add) {
  let pos = 0;
  while ((pos = buf.indexOf(USAGE, pos)) !== -1) {
    const s = buf.lastIndexOf(10, pos) + 1;
    let e = buf.indexOf(10, pos);
    if (e === -1) e = buf.length;
    pos = e;
    let o;
    try {
      o = JSON.parse(buf.toString('utf8', s, e));
    } catch {
      continue;
    }
    // the counted fields are taken; the line, with its text, goes out of scope here
    if (o?.type !== 'assistant' || String(o.sessionId ?? '') !== sessionId) continue;
    const m = o.message;
    if (!m?.usage || m.model === '<synthetic>') continue;
    const t = Date.parse(o.timestamp);
    if (!Number.isFinite(t)) continue;
    const key = m.id ? shortKey(`${m.id}:${o.requestId ?? ''}`) : '';
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    add(t, String(m.model ?? ''), claudeParts(m.usage));
  }
}

// ── Codex ───────────────────────────────────────────────────────────────────
//
// token_count events carry the session's cumulative usage; the increase from
// the one before is counted, as cli/wrapped/sources/codex.mjs does, with the
// last total kept between calls. The session is the rollout's session_meta id.

const CODEX_FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens'];

function codexDelta(now, before) {
  const down = before && CODEX_FIELDS.some((f) => num(now[f]) < num(before[f]));
  const d = {};
  for (const f of CODEX_FIELDS) d[f] = before && !down ? num(now[f]) - num(before[f]) : num(now[f]);
  return d;
}

/** Codex usage -> the five parts, as cli/wrapped/sources/codex.mjs partsOf does. */
export function codexParts(u) {
  const cacheRead = num(u.cached_input_tokens);
  const cacheWrite = num(u.cache_write_input_tokens);
  const reasoning = Math.min(num(u.output_tokens), num(u.reasoning_output_tokens));
  return {
    input: Math.max(0, num(u.input_tokens) - cacheRead - cacheWrite),
    output: num(u.output_tokens) - reasoning,
    cacheWrite,
    cacheRead,
    reasoning,
  };
}

function readCodex(state, transcript, sessionId, budget) {
  const dirty = new Set();
  const c = (state.codex ??= { model: '', before: null });
  if (!state.session) state.session = path.basename(transcript).replace(/\.jsonl$/, '');
  const got = readNew(state, transcript, budget);
  if (!got) return dirty;
  for (const line of got.buf.toString('utf8').split('\n')) {
    if (!line.includes('"token_count"') && !line.includes('"turn_context"') && !line.includes('"session_meta"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const p = o?.payload;
    if (!p) continue;
    if (o.type === 'session_meta') {
      if (p.id) state.session = String(p.id);
      if (p.model) c.model = String(p.model);
    } else if (o.type === 'turn_context') {
      if (p.model) c.model = String(p.model);
    } else if (o.type === 'event_msg' && p.type === 'token_count' && p.info?.total_token_usage) {
      const now = p.info.total_token_usage;
      const parts = codexParts(codexDelta(now, c.before));
      c.before = Object.fromEntries(CODEX_FIELDS.map((f) => [f, num(now[f])]));
      const t = Date.parse(o.timestamp);
      if (!Number.isFinite(t) || sumOf(parts) === 0) continue;
      addMark(state, t, c.model, parts, dirty);
    }
  }
  return dirty;
}

// ── Gemini CLI ──────────────────────────────────────────────────────────────
//
// A chat is one JSON document (session-*.json) or a header and records, some
// of them {"$set": …} patches that rewrite earlier messages (session-*.jsonl),
// so it is read whole each time and its counts made again, as
// cli/wrapped/sources/gemini.mjs reads it.

/** Gemini's tokens -> the five parts, as cli/wrapped/sources/gemini.mjs partsOf does. */
export function geminiParts(t) {
  const cacheRead = Math.min(num(t.input), num(t.cached));
  const parts = { input: num(t.input) - cacheRead + num(t.tool), output: num(t.output), cacheWrite: 0, cacheRead, reasoning: num(t.thoughts) };
  if (parts.input + parts.output + parts.cacheRead + parts.reasoning === 0) parts.input = num(t.total);
  return parts;
}

/** A chat's session id and its messages by id, each holding the counted fields only. */
function geminiMessages(text, file) {
  const byId = new Map();
  let session = path.basename(file).replace(/\.jsonl?$/, '');
  let n = 0;
  const put = (m) => {
    if (!m || typeof m !== 'object') return;
    const key = m.id ?? `#${n++}`;
    const kept = byId.get(key) ?? {};
    for (const f of ['type', 'timestamp', 'model', 'tokens']) if (m[f] !== undefined) kept[f] = m[f];
    byId.set(key, kept);
  };
  if (file.endsWith('.json')) {
    let o;
    try {
      o = JSON.parse(text);
    } catch {
      return { session, messages: [] };
    }
    if (o?.sessionId) session = String(o.sessionId);
    for (const m of Array.isArray(o?.messages) ? o.messages : []) put(m);
  } else {
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o?.$set) for (const m of Array.isArray(o.$set.messages) ? o.$set.messages : []) put(m);
      else if (o?.sessionId && !o.type) session = String(o.sessionId);
      else if (o?.type) put(o);
    }
  }
  return { session, messages: [...byId.values()] };
}

function readGemini(state, transcript) {
  const size = fs.statSync(transcript).size;
  if (size > GEMINI_MAX_BYTES) return new Set();
  const { session, messages } = geminiMessages(fs.readFileSync(transcript, 'utf8'), transcript);
  const before = state.marks;
  Object.assign(state, { session, marks: {}, first: 0, last: 0 });
  const touched = new Set();
  for (const m of messages) {
    if ((m.type !== 'gemini' && m.type !== 'model') || !m.tokens || typeof m.tokens !== 'object') continue;
    const t = Date.parse(m.timestamp);
    if (Number.isFinite(t)) addMark(state, t, String(m.model ?? ''), geminiParts(m.tokens), touched);
  }
  // the counts are made again from the whole chat: only the marks that came out different are said
  return new Set([...touched].filter((key) => String(before[key]) !== String(state.marks[key])));
}

const READERS = { 'claude-code': readClaude, codex: readCodex, gemini: readGemini };

// ── the line ────────────────────────────────────────────────────────────────

const pad = (n) => String(n).padStart(2, '0');
const dayOf = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** The ledger line for the session as the state has it: its totals, and the marks in `dirty` with their whole counts. */
export function lineOf(state, agent, dirty) {
  const tokens = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 };
  const byModel = new Map();
  for (const [key, mark] of Object.entries(state.marks)) {
    const model = key.slice(key.indexOf('|') + 1);
    PARTS.forEach((p, i) => (tokens[p] += mark[i]));
    byModel.set(model, (byModel.get(model) ?? 0) + mark.reduce((s, v) => s + v, 0));
  }
  let model = '';
  let most = -1;
  for (const [name, total] of byModel) if (total > most) [model, most] = [name, total];
  const marks = [...dirty]
    .map((key) => {
      const bar = key.indexOf('|');
      return [Number(key.slice(0, bar)), key.slice(bar + 1), ...state.marks[key]];
    })
    .sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return { v: LEDGER_VERSION, agent, session: state.session, day: dayOf(state.first), first: state.first, last: state.last, model, tokens, marks };
}

/** Append a line, readable by this user only. False when it could not be written, or the ledger is past its ceiling. */
function appendLine(file, line) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    let size = 0;
    try {
      size = fs.statSync(file).size;
    } catch {
      // no ledger yet
    }
    if (size > LEDGER_CEILING_BYTES) return false;
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}
