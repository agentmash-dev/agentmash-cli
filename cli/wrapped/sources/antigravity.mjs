// Antigravity: one SQLite file per conversation, in
// ~/.gemini/antigravity/conversations/<id>.db (the app) and
// ~/.gemini/antigravity-cli/conversations/<id>.db (the agy CLI).
//
// Its gen_metadata table holds one protobuf blob per model call. Read on the
// machine this was built on, the call's message has the model id at field 19
// ('gemini-4-hydrogen'), a usage message at field 4 (input tokens at 2,
// output at 3, cache writes at 4, cache reads at 5, thinking at 9 and the
// visible reply at 10, thinking + reply = output) and string pairs at field 20,
// among them last_step_index. The steps table's metadata blob has the step's
// creation time at field 1 (seconds at its field 1), which dates the call.
// A conversation whose calls carry no usage still counts as a session on the
// days it has steps, with no tokens (the slides then leave it out of token
// rankings).

import path from 'node:path';
import { antigravityConversationDirs, antigravityAppDir } from '../paths.mjs';
import { walk, exists, bornAt } from './files.mjs';
import { query, blob, available } from './sqlite.mjs';
import { decode, int, sub, str, messages } from './protobuf.mjs';

export const id = 'antigravity';
export const name = 'Antigravity';

function conversations(env) {
  const files = [];
  for (const dir of antigravityConversationDirs(env)) walk(dir, (n) => n.endsWith('.db'), files);
  return files;
}

export function detect(env, range) {
  const files = conversations(env);
  const installed = exists(antigravityAppDir(env)) || antigravityConversationDirs(env).some(exists);
  const recent = files.filter((f) => f.stat.mtimeMs >= range.start);
  const since = recent.length ? Math.max(range.start, Math.min(...recent.map((f) => bornAt(f.stat)))) : null;
  return { installed, sessions: recent.length, since, bytes: recent.reduce((s, f) => s + f.stat.size, 0) };
}

const MODEL_ID = /^[a-z0-9][a-z0-9._:/-]{1,80}$/i;

/** The model call inside one gen_metadata blob: { model, usage message, step index } or null. */
export function callOf(blobBytes) {
  const root = decode(blobBytes);
  if (!root) return null;
  for (const m of [root, ...messages(root)]) {
    const model = str(m, 19);
    const usage = sub(m, 4);
    if (!model || !MODEL_ID.test(model) || !usage) continue;
    if (int(usage, 2) === undefined && int(usage, 3) === undefined) continue;
    let step;
    for (const x of m) {
      if (x.f !== 20 || !x.msg) continue;
      if (str(x.msg, 1) === 'last_step_index') step = Number(str(x.msg, 2));
    }
    return { model, usage, step: Number.isInteger(step) ? step : undefined };
  }
  return null;
}

/** Antigravity's usage message -> our five parts. Thinking is part of output, split out. */
export function partsOf(u) {
  const n = (f) => {
    const v = int(u, f);
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  const reasoning = Math.min(n(3), n(9));
  return { input: n(2), output: n(3) - reasoning, cacheWrite: n(4), cacheRead: n(5), reasoning };
}

/** Seconds since 1970 at field 1.1 of a step's metadata, in ms. */
export function stepTime(metaBytes) {
  const meta = metaBytes ? decode(metaBytes) : null;
  const secs = int(sub(meta, 1), 1);
  return Number.isFinite(secs) && secs > 1e9 ? secs * 1000 : undefined;
}

export async function read(env, range, progress = () => {}) {
  const files = conversations(env).filter((f) => f.stat.mtimeMs >= range.start);
  if (!files.length) return { events: [] };
  if (!(await available())) {
    return { events: [], note: 'Antigravity needs Node 22.5 or newer, or the sqlite3 program, to be read' };
  }
  const events = [];
  let done = 0;
  for (const f of files) {
    const session = path.basename(f.path, '.db');
    let gens;
    let steps;
    try {
      [gens, steps] = await query(f.path, [
        `SELECT idx, ${await blob('data')} FROM gen_metadata ORDER BY idx`,
        `SELECT idx, ${await blob('metadata')} FROM steps ORDER BY idx`,
      ]);
    } catch {
      continue; // not a conversation database, or locked mid-write: the next run reads it
    }
    const times = new Map();
    for (const s of steps) {
      const t = stepTime(s.metadata);
      if (t) times.set(Number(s.idx), t);
    }
    const fallback = times.size ? Math.max(...times.values()) : f.stat.mtimeMs;
    let counted = 0;
    for (const g of gens) {
      const call = g.data ? callOf(g.data) : null;
      if (!call) continue;
      const t = (call.step !== undefined && times.get(call.step)) || fallback;
      if (!(t >= range.start && t < range.end)) continue;
      events.push({ agent: id, t, session, model: call.model, tokens: partsOf(call.usage) });
      counted++;
    }
    if (!counted) {
      // no usage in this conversation: it still was a session, on the days it has steps
      for (const t of times.values()) if (t >= range.start && t < range.end) events.push({ agent: id, t, session, model: '', tokens: null });
    }
    done += f.stat.size;
    progress(done, files.reduce((s, x) => s + x.stat.size, 0));
  }
  return { events };
}
