// Gemini CLI: ~/.gemini/tmp/<project>/chats/session-*.jsonl (current) and
// session-*.json (older). The .jsonl starts with a header line (sessionId,
// startTime), then one record per line: a message, or a {"$set": {...}} patch
// whose `messages` replaces those messages by id. The .json is one object with
// a messages array. Model replies (type "gemini") carry `model` and `tokens`
// { input, output, cached, thoughts, tool, total }, input including cached.
// Gemini CLI keeps its chats for a short time by default, so the period it
// covers is what is on disk; the story never claims more.

import fs from 'node:fs';
import path from 'node:path';
import { geminiHome } from '../paths.mjs';
import { walk, exists, bornAt } from './files.mjs';

export const id = 'gemini';
export const name = 'Gemini CLI';

const isSession = (n) => /^session-.*\.jsonl?$/.test(n);

function sessionFiles(env) {
  const home = geminiHome(env);
  return { home, files: walk(path.join(home, 'tmp'), isSession) };
}

// A session counts as history only when Gemini answered in it: here every
// session held prompts alone (no reply, no tokens). Finding that out needs a
// look for the reply marker in the file's bytes; nothing is parsed or kept.
const REPLY = /"type"\s*:\s*"(gemini|model)"/;

/**
 * What is here: the chats Gemini answered in, and the sessions agentmash's
 * usage ledger has (ledger.mjs: counts only) from before the oldest of them,
 * whose chats Gemini CLI has since deleted.
 * @param {import('../paths.mjs').Env} env
 * @param {{ start: number, end: number }} range
 * @param {import('./ledger.mjs').LedgerSession[]} [ledgered] this agent's sessions in the ledger, in the period
 */
export function detect(env, range, ledgered = []) {
  const { home, files } = sessionFiles(env);
  const recent = files.filter((f) => f.stat.mtimeMs >= range.start && f.stat.size < 64e6 && hasReply(f.path));
  const oldest = recent.length ? Math.min(...recent.map((f) => startedAt(f))) : Infinity;
  const kept = ledgered.filter((s) => s.first < oldest);
  // Gemini CLI writes ~/.gemini/settings.json on its first run; Antigravity
  // shares ~/.gemini, so that folder alone does not mean Gemini CLI is here
  const installed = exists(path.join(home, 'tmp')) || exists(path.join(home, 'settings.json')) || kept.length > 0;
  const starts = [...(recent.length ? [oldest] : []), ...kept.map((s) => s.first)];
  const since = starts.length ? Math.max(range.start, Math.min(...starts)) : null;
  return { installed, sessions: recent.length + kept.length, since, bytes: recent.reduce((s, f) => s + f.stat.size, 0) };
}

function hasReply(file) {
  try {
    return REPLY.test(fs.readFileSync(file, 'utf8'));
  } catch {
    return false;
  }
}

function startedAt(f) {
  const m = path.basename(f.path).match(/^session-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : bornAt(f.stat);
}

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

/** Gemini's tokens -> our five parts. cached is inside input; tool-use prompts are input too. */
export function partsOf(t) {
  const cacheRead = Math.min(num(t.input), num(t.cached));
  const parts = {
    input: num(t.input) - cacheRead + num(t.tool),
    output: num(t.output),
    cacheWrite: 0,
    cacheRead,
    reasoning: num(t.thoughts),
  };
  // only a total: count it as input rather than lose it
  if (parts.input + parts.output + parts.cacheRead + parts.reasoning === 0) parts.input = num(t.total);
  return parts;
}

/** All messages of one session file, by id, the last write of each winning. */
export function messagesOf(text, file) {
  const byId = new Map();
  let session = path.basename(file).replace(/\.jsonl?$/, '');
  let n = 0;
  // keeps the counted fields only: a message's text never outlives its line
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
      if (o?.$set) {
        for (const m of Array.isArray(o.$set.messages) ? o.$set.messages : []) put(m);
      } else if (o?.sessionId && !o.type) {
        session = String(o.sessionId);
      } else if (o?.type) {
        put(o);
      }
    }
  }
  return { session, messages: [...byId.values()] };
}

export function scan(text, file, range, out = []) {
  const { session, messages } = messagesOf(text, file);
  for (const m of messages) {
    if ((m.type !== 'gemini' && m.type !== 'model') || !m.tokens) continue;
    const t = Date.parse(m.timestamp);
    if (!(t >= range.start && t < range.end)) continue;
    out.push({ agent: id, t, session, model: String(m.model ?? ''), tokens: partsOf(m.tokens) });
  }
  return out;
}

export async function read(env, range, progress = () => {}) {
  const { files } = sessionFiles(env);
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
    // only the token fields survive scan(); the messages' text goes with `text`
    scan(text, f.path, range, events);
    done += f.stat.size;
    progress(done, total);
  }
  return { events };
}
