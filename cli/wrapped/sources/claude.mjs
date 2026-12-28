// Claude Code: ~/.claude/projects/<project>/<session>.jsonl, plus the
// subagent and workflow transcripts under <project>/<session>/subagents/,
// in every projects folder Claude Code may use (see paths.mjs).
//
// Each assistant entry carries message.usage, message.model, timestamp and
// sessionId. The files are big (gigabytes) and almost all of their bytes are
// prompts, tool output and replies, which we never want: the reader jumps
// from one `"usage":{` to the next with Buffer.indexOf and parses only the
// line around each match. A JSON string can never hold `"usage":{` unescaped,
// so every match is a real key. Only assistant lines count: a user line's
// toolUseResult can carry a subagent's usage, which its own transcript counts.
//
// The same parse finds the subagents the agent launched: an Agent tool call
// (Task in older versions) is a tool_use block of an assistant line, and every
// assistant line carries usage, so the jumps above land on each of them. Only
// the call's id and its subagent_type leave the line, never its prompt or
// description. A call is counted once by its id: streaming and resumed
// sessions write the same call more than once.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeRoots, claudeStatsCache, claudeConfigs } from '../paths.mjs';
import { dayOf } from '../time.mjs';
import { walk, exists, bornAt } from './files.mjs';
import { scanClaudePrompts, countClaudePrompts } from '../words.mjs';
import { promptTimes, logEvents } from './logs.mjs';

export const id = 'claude-code';
export const name = 'Claude Code';

const USAGE = Buffer.from('"usage":{');

function sessionFiles(env) {
  const roots = claudeRoots(env).filter(exists);
  const files = [];
  for (const root of roots) walk(root, (n) => n.endsWith('.jsonl'), files);
  return { roots, files };
}

/** A session's own transcript, <root>/<project>/<session>.jsonl: the person types only into these. */
const isTop = (roots, file) => roots.includes(path.dirname(path.dirname(file)));

/**
 * The sessions whose own transcript is on this machine, by id, from file names
 * alone: a session the usage ledger may stand in for is one not among them
 * (its subagents' files can outlive it; see mergeLedger in ledger.mjs).
 * @returns {Set<string>}
 */
export function topSessions(env) {
  const { roots, files } = sessionFiles(env);
  return new Set(files.filter((f) => isTop(roots, f.path)).map((f) => path.basename(f.path, '.jsonl')));
}

/**
 * What is on this machine, from file names and dates, the times in the
 * prompt log (logs.mjs: never a prompt's text), agentmash's usage ledger
 * (ledger.mjs: counts only) and the numbers in Claude Code's config
 * (readConfigSessions: never its text) before the person says yes, so the
 * line they see says as much as the story will. A session is a top-level
 * transcript (the ones in a session's own folder are its subagents), a session
 * in the ledger whose transcript is gone, a project's last session in the
 * config that neither has, or a run of logged prompts from before the first
 * transcript or ledger session (one logged inside a config session is that
 * session's).
 * @param {import('../paths.mjs').Env} env
 * @param {{ start: number, end: number }} range
 * @param {import('./ledger.mjs').LedgerSession[]} [ledgered] this agent's sessions in the ledger, in the period
 */
export function detect(env, range, ledgered = []) {
  const { roots, files } = sessionFiles(env);
  const tops = files.filter((f) => isTop(roots, f.path));
  const top = tops.filter((f) => f.stat.mtimeMs >= range.start);
  const names = new Set(tops.map((f) => path.basename(f.path, '.jsonl')));
  const gone = ledgered.filter((s) => !names.has(s.session));
  const known = new Set([...names, ...ledgered.map((s) => s.session)]);
  const configured = configOnly(readConfigSessions(env, range), known, new Set(readStatsCache(env, range).map((r) => r.day)));
  const kept = new Set(configured.map((e) => e.session));
  const installed = roots.length > 0 || exists(path.join(env.home, '.claude')) || gone.length > 0 || kept.size > 0;
  const starts = [...top.map((f) => bornAt(f.stat)), ...gone.map((s) => s.first)];
  // the config's sessions never move this earlier: the logs stand in for everything before it
  const first = starts.length ? Math.max(range.start, Math.min(...starts)) : Infinity;
  const logged = intoConfig(logEvents(id, promptTimes(env, range)[id] ?? [], first), configured);
  const logSessions = new Set(logged.map((e) => e.session).filter((s) => !kept.has(s))).size;
  const since = Math.min(logged.length ? logged[0].t : Infinity, first, ...configured.map((e) => e.t));
  return {
    installed,
    sessions: top.length + gone.length + kept.size + logSessions,
    since: Number.isFinite(since) ? since : null,
    bytes: files.reduce((s, f) => s + (f.stat.mtimeMs >= range.start ? f.stat.size : 0), 0),
  };
}

/** Anthropic usage -> our five parts. Thinking is part of output_tokens, so it is split out, never added. */
export function partsOf(u) {
  const iterations = Array.isArray(u.iterations) && u.iterations.length > 1 ? u.iterations : null;
  // With more than one iteration the top-level usage is only the last one's
  // (seen in the real files); each iteration was its own billed request.
  const list = iterations ?? [u];
  let input = 0;
  let output = 0;
  let cacheWrite = 0;
  let cacheRead = 0;
  for (const x of list) {
    input += num(x.input_tokens);
    output += num(x.output_tokens);
    cacheWrite += num(x.cache_creation_input_tokens);
    cacheRead += num(x.cache_read_input_tokens);
  }
  const reasoning = Math.min(output, num(u.output_tokens_details?.thinking_tokens));
  return { input, output: output - reasoning, cacheWrite, cacheRead, reasoning };
}

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

const LAUNCHERS = new Set(['Agent', 'Task']);

/**
 * The subagent launches in one assistant message: { id, type } per Agent (or
 * Task) tool call, the type 'general-purpose' when the call names none, which
 * is what Claude Code runs then.
 * @param {any} message
 * @param {{ id: string, type: string }[]} out
 */
export function launchesOf(message, out) {
  if (!Array.isArray(message?.content)) return out;
  for (const b of message.content) {
    if (b?.type !== 'tool_use' || !LAUNCHERS.has(b.name) || typeof b.id !== 'string') continue;
    const type = b.input?.subagent_type;
    out.push({ id: b.id, type: typeof type === 'string' && type.trim() ? type.trim().slice(0, 120) : 'general-purpose' });
  }
  return out;
}

/**
 * Pull the usage entries out of one transcript's bytes.
 * @param {Buffer} buf
 * @param {Set<string>} seen message.id + requestId already counted (streaming writes duplicates)
 * @param {{ start: number, end: number }} range
 * @param {object[]} out
 * @param {{ id: string, type: string }[]} [launches] subagent launches in the period, deduped later by id
 */
export function scan(buf, seen, range, out, launches) {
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
      continue; // a line cut off mid-write: the session is still running
    }
    // keep only the fields we count; the line, with its text, goes out of scope here
    if (o?.type !== 'assistant') continue;
    const m = o.message;
    if (!m?.usage || m.model === '<synthetic>') continue;
    const t = Date.parse(o.timestamp);
    if (!(t >= range.start && t < range.end)) continue;
    // before the usage dedupe: each streamed line of a message holds its own content block
    if (launches) launchesOf(m, launches);
    const key = m.id ? `${m.id}:${o.requestId ?? ''}` : '';
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push({ agent: id, t, session: String(o.sessionId ?? ''), model: String(m.model ?? ''), tokens: partsOf(m.usage), key });
  }
  return out;
}

/**
 * Read every transcript changed since the period began.
 * @param {import('../paths.mjs').Env} env
 * @param {{ start: number, end: number }} range
 * @param {(done: number, total: number) => void} [progress] bytes read so far
 * @param {{ prompts?: ((text: string) => void) | null, workers?: number }} [opts] prompts: where the person's
 *   prompts go, one at a time, only when they said yes to counting words; workers: force that many (tests)
 * @returns {Promise<{ events: object[], extra: object[], launches: string[] }>} launches: one subagent_type per launch
 */
export async function read(env, range, progress = () => {}, opts = {}) {
  const { roots, files } = sessionFiles(env);
  // a transcript last written before the period began cannot hold an event in it
  const todo = files.filter((f) => f.stat.mtimeMs >= range.start).map((f) => ({ path: f.path, size: f.stat.size, top: isTop(roots, f.path) }));
  const total = todo.reduce((s, f) => s + f.size, 0);
  const prompts = typeof opts.prompts === 'function';
  // Parsing is the slow part (8 GB of transcripts took 12 s on one thread):
  // past a few hundred MB, workers share the files and this thread dedupes.
  const workers = opts.workers ?? Math.min(4, Math.max(1, (os.availableParallelism?.() ?? os.cpus().length) - 1));
  const parallel = opts.workers ? opts.workers > 0 : total > 300e6 && workers > 1;
  const got = parallel ? await readParallel(todo, range, workers, total, progress, prompts) : await readInline(todo, range, total, progress, prompts);
  if (prompts) countClaudePrompts(got.prompts, opts.prompts);
  return { events: dedupe(got.events), extra: readStatsCache(env, range), launches: launchTypes(got.launches) };
}

/** One type per launch, each tool call id once, whichever file it was read from. */
export function launchTypes(launches) {
  const byId = new Map();
  for (const l of launches) if (!byId.has(l.id)) byId.set(l.id, l.type);
  return [...byId.values()];
}

async function readInline(todo, range, total, progress, prompts) {
  const events = [];
  const launches = [];
  const found = [];
  let done = 0;
  for (const f of todo) {
    let buf;
    try {
      buf = await fs.promises.readFile(f.path);
    } catch {
      continue; // removed or unreadable since the listing
    }
    scan(buf, new Set(), range, events, launches);
    if (prompts && f.top) for (const p of scanClaudePrompts(buf, range)) found.push({ path: f.path, ...p });
    done += f.size;
    progress(done, total);
  }
  return { events, launches, prompts: found };
}

/**
 * Drop an entry seen in another transcript too (a resumed session copies its
 * history into a new file). Sorted first, so the copy that stays never
 * depends on the order files were read in: the same machine gives the same
 * story every run.
 */
export function dedupe(events) {
  events.sort((a, b) => a.t - b.t || (a.session < b.session ? -1 : a.session > b.session ? 1 : 0));
  const seen = new Set();
  const out = [];
  for (const e of events) {
    if (e.key) {
      if (seen.has(e.key)) continue;
      seen.add(e.key);
    }
    delete e.key;
    out.push(e);
  }
  return out;
}

async function readParallel(todo, range, count, total, progress, prompts) {
  const { Worker } = await import('node:worker_threads');
  // biggest files first, each to the least loaded worker, so they finish together
  const shares = Array.from({ length: count }, () => ({ size: 0, files: [] }));
  for (const f of [...todo].sort((a, b) => b.size - a.size)) {
    const share = shares.reduce((a, b) => (b.size < a.size ? b : a));
    share.size += f.size;
    share.files.push(f);
  }
  const events = [];
  const launches = [];
  const found = [];
  let done = 0;
  await Promise.all(
    shares
      .filter((s) => s.files.length)
      .map(
        (share) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(new URL('./claude-worker.mjs', import.meta.url), { workerData: { files: share.files, range, prompts } });
            worker.on('message', (msg) => {
              if (msg.end) return;
              for (const e of msg.events) events.push(e);
              for (const l of msg.launches) launches.push(l);
              for (const p of msg.prompts) found.push({ path: msg.path, ...p });
              done += msg.done;
              progress(done, total);
            });
            worker.on('error', reject);
            worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`a Claude Code reader stopped (exit ${code})`))));
          })
      )
  );
  return { events, launches, prompts: found };
}

/**
 * ~/.claude/stats-cache.json, when Claude Code keeps one: daily token counts
 * per model that outlive the transcripts Claude Code deletes after
 * cleanupPeriodDays. Its format could not be checked on the machine this was
 * built on (no such file there), so anything unexpected is ignored. The
 * caller uses these days only where no transcript covers them.
 * @returns {{ day: string, model: string, tokens: number }[]}
 */
export function readStatsCache(env, range) {
  let json;
  try {
    json = JSON.parse(fs.readFileSync(claudeStatsCache(env), 'utf8'));
  } catch {
    return [];
  }
  const rows = Array.isArray(json?.dailyModelTokens) ? json.dailyModelTokens : [];
  const out = [];
  for (const row of rows) {
    if (typeof row?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const byModel = row.tokensByModel && typeof row.tokensByModel === 'object' ? row.tokensByModel : {};
    for (const [model, tokens] of Object.entries(byModel)) {
      if (Number.isFinite(tokens) && tokens > 0) out.push({ day: row.date, model, tokens });
    }
  }
  return out.filter((r) => {
    const [y, m, d] = r.day.split('-').map(Number);
    const t = new Date(y, m - 1, d, 12).getTime();
    return t >= range.start && t < range.end;
  });
}

/**
 * Claude Code's own config, ~/.claude.json (and <dir>/.claude.json for each
 * $CLAUDE_CONFIG_DIR entry), keeps each project's last session after the
 * transcript is deleted (on the machine this was built on, 34 of the 39 there,
 * 628M tokens): its id, when it started (lastStartTime), how long it ran
 * (lastDuration) and its tokens by model (lastModelUsage), or in all
 * (lastTotal*) without one. Older versions wrote when it ended
 * (lastSessionModified) instead of when it started. The file is parsed whole,
 * as JSON has to be, and only those numbers and the id are picked from it:
 * never lastSessionFirstPrompt or any other text, which goes out of scope with
 * the parse.
 *
 * A session becomes one event per model at its end, and one with no tokens at
 * its start so it has its span; an event outside the period is left out. The
 * caller adds a session only when nothing else has it (configOnly).
 * @param {import('../paths.mjs').Env} env
 * @param {{ start: number, end: number }} range
 * @returns {object[]} marked fromConfig
 */
export function readConfigSessions(env, range) {
  const events = [];
  const seen = new Set();
  const inRange = (t) => t >= range.start && t < range.end;
  for (const file of claudeConfigs(env)) {
    let json;
    try {
      json = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const projects = json?.projects && typeof json.projects === 'object' ? Object.values(json.projects) : [];
    for (const p of projects) {
      const s = configSession(p);
      if (!s || seen.has(s.session)) continue;
      seen.add(s.session);
      if (s.start < s.end && inRange(s.start)) events.push({ agent: id, t: s.start, session: s.session, model: '', tokens: null, fromConfig: true });
      if (!inRange(s.end)) continue;
      for (const [model, tokens] of s.counts) events.push({ agent: id, t: s.end, session: s.session, model, tokens, fromConfig: true });
    }
  }
  return events;
}

/** One project's last session from its config entry: the id, start, end and counts, nothing else. */
function configSession(p) {
  const session = p?.lastSessionId;
  if (typeof session !== 'string' || !session) return null;
  const duration = num(p.lastDuration);
  let start;
  let end;
  if (num(p.lastStartTime)) end = (start = p.lastStartTime) + duration;
  else if (num(p.lastSessionModified)) start = (end = p.lastSessionModified) - duration;
  else return null;
  const tokens = (input, output, cacheWrite, cacheRead) => ({ input: num(input), output: num(output), cacheWrite: num(cacheWrite), cacheRead: num(cacheRead), reasoning: 0 });
  const byModel = p.lastModelUsage && typeof p.lastModelUsage === 'object' ? Object.entries(p.lastModelUsage) : [];
  const counts = byModel.length
    ? byModel.map(([model, u]) => [model, tokens(u?.inputTokens, u?.outputTokens, u?.cacheCreationInputTokens, u?.cacheReadInputTokens)])
    : [['', tokens(p.lastTotalInputTokens, p.lastTotalOutputTokens, p.lastTotalCacheCreationInputTokens, p.lastTotalCacheReadInputTokens)]];
  const kept = counts.filter(([, t]) => t.input + t.output + t.cacheWrite + t.cacheRead > 0);
  return kept.length ? { session, start, end, counts: kept } : null;
}

/**
 * The config's sessions nobody else has. A session whose id a transcript, a
 * subagent's file, the usage ledger or any other reader gave keeps that data,
 * and one that ended on a day Claude Code's stats cache counts is in that
 * day's count already.
 * @param {object[]} events from readConfigSessions
 * @param {Set<string>} known the session ids counted already
 * @param {Set<string>} [cacheDays] the days the stats cache stands in for
 */
export function configOnly(events, known, cacheDays = new Set()) {
  const taken = new Set(events.filter((e) => known.has(e.session) || (e.tokens && cacheDays.has(dayOf(e.t)))).map((e) => e.session));
  return events.filter((e) => !taken.has(e.session));
}

/**
 * The prompt log's events, with each one logged between a config session's
 * start and end made that session's own: so one real session is never two,
 * and the days and hours of its prompts stay in the story. Dropping them
 * instead lost a day and 8 hours on the machine this was built on, since a
 * session the config gives has events only at its start and end (one there
 * ran from Aug 20 to Aug 23).
 * @param {object[]} logged from logs.mjs logEvents
 * @param {object[]} configured from configOnly
 */
export function intoConfig(logged, configured) {
  const spans = new Map();
  for (const e of configured) {
    const s = spans.get(e.session);
    if (s) {
      s[0] = Math.min(s[0], e.t);
      s[1] = Math.max(s[1], e.t);
    } else spans.set(e.session, [e.t, e.t]);
  }
  if (!spans.size) return logged;
  const list = [...spans];
  return logged.map((e) => {
    const hit = list.find(([, [a, b]]) => e.t >= a && e.t <= b);
    return hit ? { ...e, session: hit[0] } : e;
  });
}
