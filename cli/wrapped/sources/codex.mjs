// Codex: $CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl and
// $CODEX_HOME/archived_sessions (default ~/.codex).
//
// event_msg lines of type token_count carry the session's cumulative usage
// (info.total_token_usage). We count the increase between consecutive ones:
// it adds up to the session's final total exactly, where summing
// info.last_token_usage over-counts whenever Codex repeats an event (3% on the
// machine this was built on). In Codex's numbers total_tokens = input_tokens +
// output_tokens: cached_input_tokens (and cache_write_input_tokens) are part
// of input and reasoning_output_tokens part of output, so they are split out,
// never added again. The model comes from the turn_context line before.
//
// The person's prompts are read in the same pass, only when they said yes to
// counting words: see words.mjs for which user messages are theirs.
//
// Rollouts go: Codex's own thread index, $CODEX_HOME/state_<n>.sqlite (table
// threads), keeps a token total per conversation after its rollout file is
// gone (71 of 78 conversations, 60.6M of 61.3M tokens on the machine this was
// built on). Those totals count, one per conversation at the time it began,
// for every thread whose rollout is not on disk to be read; only the id, the
// time, the total and the model are selected, never its title, preview or
// first message.

import fs from 'node:fs';
import path from 'node:path';
import { codexHome } from '../paths.mjs';
import { walk, exists, bornAt } from './files.mjs';
import { query } from './sqlite.mjs';
import { codexPrompt, codexPromptMarker } from '../words.mjs';

export const id = 'codex';
export const name = 'Codex';

function rollouts(env) {
  const home = codexHome(env);
  const files = [];
  for (const dir of [path.join(home, 'sessions'), path.join(home, 'archived_sessions')]) {
    walk(dir, (n) => n.startsWith('rollout-') && n.endsWith('.jsonl'), files);
  }
  return { home, files };
}

/** The day a rollout started, from its folder (sessions/2026/11/24) or its name (rollout-2026-11-24T...). */
function startedAt(f) {
  const m = f.path.match(/rollout-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  return bornAt(f.stat);
}

/** A rollout's conversation id, from its name: rollout-<started>-<id>.jsonl. */
const rolloutId = (f) => path.basename(f.path, '.jsonl').replace(/^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-/, '');

/**
 * What is here: the rollouts on disk, the conversations Codex's thread index
 * still counts whose rollouts are gone (their times and totals only, never
 * their text), and those only agentmash's usage ledger still has (ledger.mjs:
 * counts only), so the line the person sees says as much as the story will.
 * @param {import('../paths.mjs').Env} env
 * @param {{ start: number, end: number }} range
 * @param {import('./ledger.mjs').LedgerSession[]} [ledgered] this agent's sessions in the ledger, in the period
 */
export async function detect(env, range, ledgered = []) {
  const { home, files } = rollouts(env);
  const recent = files.filter((f) => f.stat.mtimeMs >= range.start);
  const gone = await readThreads(env, range).catch(() => []);
  const known = new Set([...files.map(rolloutId), ...gone.map((e) => e.session.slice('codex-thread-'.length))]);
  const kept = ledgered.filter((s) => !known.has(s.session));
  const starts = [...recent.map(startedAt), ...gone.map((e) => e.t), ...kept.map((s) => s.first)];
  const since = starts.length ? Math.max(range.start, Math.min(...starts)) : null;
  return { installed: exists(home) || kept.length > 0, sessions: recent.length + gone.length + kept.length, since, bytes: recent.reduce((s, f) => s + f.stat.size, 0) };
}

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens'];

/** Cumulative usage minus the previous one; a total that went down (a new thread) counts whole. */
function delta(now, before) {
  const down = before && FIELDS.some((f) => num(now[f]) < num(before[f]));
  const d = {};
  for (const f of FIELDS) d[f] = before && !down ? num(now[f]) - num(before[f]) : num(now[f]);
  return d;
}

/** Codex usage -> our five parts (see the header for why the subtractions). */
export function partsOf(u) {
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

/**
 * One rollout's text -> usage events. Only three line types are parsed at all,
 * and the person's prompts when prompts is given (where each one's text goes).
 * @param {string} text
 * @param {string} file
 * @param {{ start: number, end: number }} range
 * @param {object[]} [out]
 * @param {((text: string) => void) | null} [prompts]
 */
export function scan(text, file, range, out = [], prompts = null) {
  let session = path.basename(file).replace(/\.jsonl$/, '');
  let model = '';
  let before = null;
  const events = Boolean(prompts) && text.includes('"type":"user_message"');
  const marker = codexPromptMarker(events);
  for (const line of text.split('\n')) {
    if (prompts && line.includes(marker)) codexPrompt(line, range, events, prompts);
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
      if (p.id) session = String(p.id);
      if (p.model) model = String(p.model);
    } else if (o.type === 'turn_context') {
      if (p.model) model = String(p.model);
    } else if (o.type === 'event_msg' && p.type === 'token_count' && p.info?.total_token_usage) {
      const now = p.info.total_token_usage;
      const d = delta(now, before);
      before = now;
      const t = Date.parse(o.timestamp);
      const tokens = partsOf(d);
      if (!(t >= range.start && t < range.end)) continue;
      if (tokens.input + tokens.output + tokens.cacheWrite + tokens.cacheRead + tokens.reasoning === 0) continue;
      out.push({ agent: id, t, session, model, tokens });
    }
  }
  return out;
}

/**
 * @param {import('../paths.mjs').Env} env
 * @param {{ start: number, end: number }} range
 * @param {(done: number, total: number) => void} [progress]
 * @param {{ prompts?: ((text: string) => void) | null }} [opts] prompts: only when the person said yes to counting words
 */
export async function read(env, range, progress = () => {}, opts = {}) {
  const { files } = rollouts(env);
  const todo = files.filter((f) => f.stat.mtimeMs >= range.start);
  const total = todo.reduce((s, f) => s + f.stat.size, 0);
  const events = [];
  let done = 0;
  for (const f of todo) {
    let text;
    try {
      text = await fs.promises.readFile(f.path, 'utf8');
    } catch {
      continue;
    }
    scan(text, f.path, range, events, opts.prompts ?? null);
    done += f.stat.size;
    progress(done, total);
  }
  for (const e of await readThreads(env, range)) events.push(e);
  return { events };
}

/** The newest state_<n>.sqlite in Codex's home, or null. */
function stateDb(env) {
  const home = codexHome(env);
  let names;
  try {
    names = fs.readdirSync(home);
  } catch {
    return null;
  }
  const dbs = names.filter((n) => /^state_\d+\.sqlite$/.test(n)).sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0]));
  return dbs.length ? path.join(home, dbs[0]) : null;
}

/**
 * Conversations whose rollout is gone, from Codex's thread index: one event
 * each, at the time it began, holding its token total (as input: the index
 * keeps no split). Nothing when the index is missing or not the shape we know.
 */
export async function readThreads(env, range) {
  const file = stateDb(env);
  if (!file) return [];
  let rows;
  try {
    [rows] = await query(file, ['SELECT id, rollout_path, created_at, created_at_ms, tokens_used, model FROM threads WHERE tokens_used > 0']);
  } catch {
    try {
      [rows] = await query(file, ['SELECT id, rollout_path, created_at, tokens_used FROM threads WHERE tokens_used > 0']);
    } catch {
      return [];
    }
  }
  const out = [];
  for (const r of rows) {
    if (typeof r.rollout_path === 'string' && r.rollout_path && exists(r.rollout_path)) continue;
    const t = Number(r.created_at_ms) || Number(r.created_at) * 1000;
    const tokens = Number(r.tokens_used);
    if (!(t >= range.start && t < range.end) || !(tokens > 0)) continue;
    out.push({ agent: id, t, session: `codex-thread-${r.id}`, model: typeof r.model === 'string' ? r.model : '', tokens: { input: tokens, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 }, estimated: true });
  }
  return out;
}
