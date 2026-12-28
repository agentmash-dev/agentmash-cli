// The usage ledger agentmash's hooks keep on this machine
// (hooks/usage_ledger.mjs, which says what a line holds): every Claude Code,
// Codex and Gemini CLI session they ran in, with its token counts by quarter
// hour and model, written as it happened. The agents delete their own history
// (Claude Code a transcript after cleanupPeriodDays, 30 by default), and the
// ledger does not, so it is what lets a story count the months before them.
//
//   ~/.agentmash/usage.jsonl (under AGENTMASH_HOME when set)
//
// Counts only: no prompt, reply or path is in it, so reading it before the
// person says yes to an agent (to say how far back that agent goes) reads
// nothing of theirs. Its sessions are used only for the agents they said yes
// to, and none is counted twice: a session keeps the events the agent's own
// files gave while its file is on this machine (mergeLedger).

import fs from 'node:fs';
import path from 'node:path';

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const totalOf = (t) => t.input + t.output + t.cacheWrite + t.cacheRead + t.reasoning;

/** ~/.agentmash/usage.jsonl, or under AGENTMASH_HOME. */
export function ledgerFile(env) {
  return path.join(env.vars.AGENTMASH_HOME || env.home, '.agentmash', 'usage.jsonl');
}

/**
 * @typedef {{ q: number, model: string, parts: number[] }} Mark
 * @typedef {{ agent: string, session: string, first: number, last: number, marks: Map<string, Mark> }} LedgerSession
 */

/** Every session in the ledger, by agent and session: see parseLedger. An empty map when there is no ledger. */
export function readLedger(env) {
  let text;
  try {
    text = fs.readFileSync(ledgerFile(env), 'utf8');
  } catch {
    return new Map();
  }
  return parseLedger(text);
}

/**
 * The ledger's lines, merged per session: for each quarter hour and model the
 * largest count any line gives (a later line repeats a mark with its whole
 * count so far, and a line written twice changes nothing), first the earliest
 * and last the latest. A line that is not the shape the hooks write is passed
 * over.
 * @param {string} text
 * @returns {Map<string, LedgerSession>} keyed `${agent}\0${session}`
 */
export function parseLedger(text) {
  const sessions = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue; // a line cut off mid-write
    }
    if (o?.v !== 1 || typeof o.agent !== 'string' || typeof o.session !== 'string' || !o.session) continue;
    if (!Number.isFinite(o.first) || !Number.isFinite(o.last) || !Array.isArray(o.marks)) continue;
    const key = `${o.agent}\u0000${o.session}`;
    let s = sessions.get(key);
    if (!s) sessions.set(key, (s = { agent: o.agent, session: o.session, first: o.first, last: o.last, marks: new Map() }));
    s.first = Math.min(s.first, o.first);
    s.last = Math.max(s.last, o.last);
    for (const mark of o.marks) {
      if (!Array.isArray(mark) || !Number.isFinite(mark[0]) || typeof mark[1] !== 'string') continue;
      const [q, model, ...parts] = mark;
      const k = `${q}|${model}`;
      const m = s.marks.get(k) ?? { q, model, parts: [0, 0, 0, 0, 0] };
      for (let i = 0; i < 5; i++) m.parts[i] = Math.max(m.parts[i], num(parts[i]));
      s.marks.set(k, m);
    }
  }
  return sessions;
}

/**
 * One session's events in the period: one per quarter hour and model, at the
 * quarter hour's start (the first at the session's first event, which falls
 * in it), and a moment with no tokens at its last event, so the session's span
 * and the hours it covered come out as they were.
 * @param {LedgerSession} s
 * @param {{ start: number, end: number }} range
 */
export function ledgerEvents(s, range) {
  const events = [];
  let latest = -Infinity;
  const marks = [...s.marks.values()].sort((a, b) => a.q - b.q || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0));
  for (const m of marks) {
    const t = Math.min(Math.max(m.q, s.first), s.last);
    const [input, output, cacheWrite, cacheRead, reasoning] = m.parts;
    const tokens = { input, output, cacheWrite, cacheRead, reasoning };
    if (!(t >= range.start && t < range.end) || totalOf(tokens) === 0) continue;
    events.push({ agent: s.agent, t, session: s.session, model: m.model, tokens });
    latest = Math.max(latest, t);
  }
  if (events.length && s.last > latest && s.last < range.end) events.push({ agent: s.agent, t: s.last, session: s.session, model: '', tokens: null });
  return events;
}

/** A Codex thread-index event's session as the ledger names it: the conversation's id. */
const sessionKey = (e) => `${e.agent}\u0000${e.estimated && e.session.startsWith('codex-thread-') ? e.session.slice('codex-thread-'.length) : e.session}`;

/**
 * The sessions whose own file is on this machine, by agent, for an agent whose
 * files are named by session and can outlive a session in part: Claude Code
 * keeps a session's subagents in files of their own, and here they outlived
 * the session's transcript (7 of 67 sessions with subagents). From
 * claude.mjs topSessions, names only. An agent left out keeps a session in one
 * file, and an event of the session's from the readers says it is there.
 * @typedef {Map<string, Set<string>>} Present
 */

/**
 * The ledger's sessions in with the readers' events, none counted twice. A
 * session whose own file is still on this machine keeps what that file gave:
 * the file has each message by its id, which is how a copy of one in another
 * session's file is told apart, and the ledger has counts only. A session
 * whose file is gone takes the ledger's events in place of whatever is left
 * of it, when the ledger counted more tokens for it in the period. A Codex
 * conversation the thread index alone still knows (`estimated`, its total with
 * no split) gives way to the ledger's equal count, which has the split and the
 * hours.
 * @param {object[]} events the readers' events, in the period
 * @param {Map<string, LedgerSession>} ledger
 * @param {Set<string>} agents the agents the person said yes to
 * @param {{ start: number, end: number }} range
 * @param {Present} [present]
 * @returns {{ events: object[], filled: Set<string> }} filled: the agents the ledger gave a session to
 */
export function mergeLedger(events, ledger, agents, range, present = new Map()) {
  const counted = new Map();
  for (const e of events) {
    if (!agents.has(e.agent) || !e.tokens || !e.session) continue;
    const key = sessionKey(e);
    const c = counted.get(key) ?? { files: 0, estimated: 0 };
    c[e.estimated ? 'estimated' : 'files'] += totalOf(e.tokens);
    counted.set(key, c);
  }
  const replaced = new Set();
  const added = [];
  const filled = new Set();
  for (const [key, s] of ledger) {
    if (!agents.has(s.agent)) continue;
    const c = counted.get(key);
    const named = present.get(s.agent);
    if (named ? named.has(s.session) : c?.files) continue;
    const own = ledgerEvents(s, range);
    const total = own.reduce((sum, e) => sum + (e.tokens ? totalOf(e.tokens) : 0), 0);
    if (!total || (c && (total <= c.files || total < c.estimated))) continue;
    if (c) replaced.add(key);
    for (const e of own) added.push(e);
    filled.add(s.agent);
  }
  const kept = replaced.size ? events.filter((e) => !e.session || !replaced.has(sessionKey(e))) : events;
  return { events: kept.concat(added), filled };
}

/**
 * One agent's sessions in the ledger that have counts in the period, for its
 * reader's detect, which knows which of them its own files still hold.
 * @param {Map<string, LedgerSession>} ledger
 * @param {string} agent
 * @param {{ start: number, end: number }} range
 * @returns {LedgerSession[]}
 */
export function ledgerSessions(ledger, agent, range) {
  return [...ledger.values()].filter((s) => s.agent === agent && s.last >= range.start && s.first < range.end && s.marks.size > 0);
}
