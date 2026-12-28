// Cursor keeps usage on its servers, so it is read only after the person says
// yes, and two ways:
//
// 1. Automatic: the Cursor app's sign-in in globalStorage/state.vscdb
//    (ItemTable, cursorAuth/accessToken). Community tools turn that JWT into
//    the dashboard's session cookie, WorkosCursorSessionToken =
//    url-encoded "<userId>::<accessToken>" (userId: the JWT's sub after "|"),
//    and call the endpoint behind the dashboard's Export button. Newer Cursor
//    builds store the token encrypted and bound to a DPoP key (seen on the
//    machine this was built on); that cannot become a cookie, so this route
//    runs only when the stored token is a plain JWT. The token stays in this
//    process's memory, goes only to cursor.com, and is never printed.
// 2. By hand: we open the dashboard's own export link (the dashboard's Export
//    button gives the current month only, and the link takes no more than 31
//    days), 31 days at a time from the newest, the browser
//    downloads each with the person's sign-in there, and we pick them up from
//    Downloads and put them together. Two exports are known: the older usage-events CSV (Date,
//    Model, Input (w/ Cache Write), ..., Total Tokens) and the unified
//    billing-items one the dashboard downloads from grok.com since late 2026
//    (Event Time, Product, Model, Usage = JSON of prompt / cached prompt /
//    cache write / completion text tokens).
//
// The CSV has no sessions, so a session here is a run of calls with no gap
// over 30 minutes, the same rule that splits long sessions elsewhere.

import fs from 'node:fs';
import path from 'node:path';
import { cursorStateDb, cursorAppDir, downloadsDir } from '../paths.mjs';
import { exists } from './files.mjs';
import { query, available } from './sqlite.mjs';

export const id = 'cursor';
export const name = 'Cursor';
export const DASHBOARD = 'https://cursor.com/dashboard/usage';
const GAP = 30 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

/**
 * The link behind the dashboard's Export button (grok.com since late 2026)
 * for one stretch of at most 31 days, in whole UTC days as the dashboard asks
 * for them; a longer stretch is refused ("no longer than 31 days").
 */
export function exportUrl(from, to) {
  return `https://grok.com/dashboard/api/dashboard/v2/export-billing-items-csv?${new URLSearchParams({ scope: 'user', startTime: new Date(from).toISOString(), endTime: new Date(to).toISOString() })}`;
}

/**
 * The export links that cover the range in as few as the 31-day limit
 * allows, whole UTC days, newest first: the newest stretch is the one most
 * people have, and it tells whether the browser is signed in.
 * @returns {{ from: number, to: number, url: string }[]}
 */
export function exportWindows(range) {
  const start = Math.floor(range.start / DAY) * DAY;
  const windows = [];
  for (let to = Math.ceil(range.end / DAY) * DAY; to > start; to -= 31 * DAY) {
    const from = Math.max(start, to - 31 * DAY);
    windows.push({ from, to, url: exportUrl(from, to) });
  }
  return windows;
}

export function detect(env) {
  const installed = exists(cursorAppDir(env)) || exists(path.join(env.home, '.cursor'));
  return { installed, sessions: null, since: null, bytes: 0 };
}

/** The stored sign-in, when it is a plain JWT; else null with why. */
export async function storedToken(env) {
  const db = cursorStateDb(env);
  if (!exists(db)) return { token: null, why: 'no Cursor sign-in on this machine' };
  if (!(await available())) return { token: null, why: 'no way to read Cursor\'s sign-in here' };
  let rows;
  try {
    [rows] = await query(db, ["SELECT value FROM ItemTable WHERE key = 'cursorAuth/accessToken'"]);
  } catch {
    return { token: null, why: 'Cursor\'s sign-in could not be read' };
  }
  const value = rows?.[0]?.value;
  const token = typeof value === 'string' ? value : Buffer.isBuffer(value) ? value.toString('utf8') : '';
  const userId = jwtUser(token);
  if (!userId) return { token: null, why: token ? 'Cursor keeps its sign-in encrypted' : 'Cursor is not signed in' };
  return { token, userId };
}

/** The user id in a JWT's sub ("auth0|user_01..." -> "user_01..."), or null when it is not a JWT. */
export function jwtUser(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const sub = String(payload?.sub ?? '');
    if (!sub) return null;
    return sub.includes('|') ? sub.split('|').pop() : sub;
  } catch {
    return null;
  }
}

/**
 * Fetch usage with the stored sign-in. The CSV export first (the Export
 * button's own endpoint), then the paged JSON the dashboard's table reads.
 * Throws a plain sentence on failure; the caller falls back to the CSV route.
 */
export async function fetchUsage({ token, userId }, range, fetchImpl = fetch) {
  const headers = {
    Cookie: `WorkosCursorSessionToken=${encodeURIComponent(`${userId}::${token}`)}`,
    Origin: 'https://cursor.com',
    Referer: 'https://cursor.com/dashboard',
    'User-Agent': 'agentmash-wrapped',
  };
  const params = `startDate=${range.start}&endDate=${range.end}&strategy=tokens`;
  try {
    const res = await fetchImpl(`https://cursor.com/api/dashboard/export-usage-events-csv?${params}`, { headers, signal: AbortSignal.timeout(15000) });
    if (res.ok) {
      const events = parseCsv(await res.text(), range);
      if (events) return events;
    }
  } catch {
    // try the JSON endpoint next
  }
  const events = [];
  for (let page = 1; page <= 400; page++) {
    let res;
    try {
      res = await fetchImpl('https://cursor.com/api/dashboard/get-filtered-usage-events', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId: 0, startDate: String(range.start), endDate: String(range.end), page, pageSize: 500 }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new Error('cursor.com did not answer');
    }
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'cursor.com did not accept the stored sign-in' : `cursor.com answered ${res.status}`);
    const json = await res.json().catch(() => null);
    const rows = Array.isArray(json?.usageEventsDisplay) ? json.usageEventsDisplay : null;
    if (!rows) throw new Error('cursor.com answered in a shape we do not know');
    for (const r of rows) {
      const u = r.tokenUsage ?? {};
      const t = Number(r.timestamp);
      const tokens = {
        input: num(u.inputTokens),
        output: num(u.outputTokens),
        cacheWrite: num(u.cacheWriteTokens),
        cacheRead: num(u.cacheReadTokens),
        reasoning: 0,
      };
      if (t >= range.start && t < range.end && total(tokens) > 0) events.push({ agent: id, t, session: '', model: String(r.model ?? ''), tokens });
    }
    const count = Number(json.totalUsageEventsCount);
    if (rows.length === 0 || (Number.isFinite(count) && page * 500 >= count)) break;
  }
  return sessionize(events);
}

const num = (v) => {
  const n = typeof v === 'string' ? Number(v.replace(/[,\s]/g, '')) : Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const total = (t) => t.input + t.output + t.cacheWrite + t.cacheRead + t.reasoning;

/** RFC 4180 rows: quoted fields may hold commas, quotes and newlines. */
export function csvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** Which column holds what, from the header; null when this is not Cursor's usage export. */
export function columns(header) {
  const find = (re) => header.findIndex((h) => re.test(h.trim()));
  // the unified billing-items export: one JSON cell of token counts per row
  const unified = { date: find(/^event time$/i), model: find(/^model$/i), usage: find(/^usage$/i) };
  if (unified.date >= 0 && unified.model >= 0 && unified.usage >= 0) return { unified: true, ...unified };
  const cols = {
    date: find(/^date$/i),
    model: find(/^model$/i),
    inWith: find(/^input.*w\/\s*cache write/i),
    inWithout: find(/^input.*w\/o\s*cache write/i),
    cacheRead: find(/^cache read/i),
    output: find(/^output/i),
    total: find(/^total tokens/i),
  };
  if (cols.date < 0 || cols.model < 0 || (cols.total < 0 && cols.output < 0)) return null;
  return cols;
}

/**
 * Cursor's usage CSV -> events, or null when the text is not one. Input with
 * cache write minus input without it is the cache write; the total is input
 * with cache write + cache read + output, as Cursor writes it.
 */
export function parseCsv(text, range) {
  const rows = csvRows(String(text).replace(/^\uFEFF/, ''));
  if (rows.length === 0) return null;
  const cols = columns(rows[0]);
  if (!cols) return null;
  const at = (r, i) => (i >= 0 ? r[i] : '');
  const events = [];
  for (const r of rows.slice(1)) {
    const t = Date.parse(at(r, cols.date));
    if (!(t >= range.start && t < range.end)) continue;
    if (cols.unified) {
      let u;
      try {
        u = JSON.parse(at(r, cols.usage) || '{}');
      } catch {
        continue;
      }
      // prompt text tokens are the uncached input; cached prompt tokens were read from the cache
      const tokens = {
        input: num(u['prompt-text-tokens']),
        output: num(u['completion-text-tokens']),
        cacheWrite: num(u['cache-write-text-tokens']),
        cacheRead: num(u['cached-prompt-text-tokens']),
        reasoning: num(u['reasoning-text-tokens']),
      };
      if (total(tokens) === 0) continue;
      events.push({ agent: id, t, session: '', model: String(at(r, cols.model)).trim(), tokens });
      continue;
    }
    const inWithout = num(at(r, cols.inWithout));
    const inWith = num(at(r, cols.inWith));
    const tokens = {
      input: inWithout,
      output: num(at(r, cols.output)),
      cacheWrite: Math.max(0, inWith - inWithout),
      cacheRead: num(at(r, cols.cacheRead)),
      reasoning: 0,
    };
    // an export with only a total still counts, as input
    if (total(tokens) === 0) tokens.input = num(at(r, cols.total));
    if (total(tokens) === 0) continue;
    events.push({ agent: id, t, session: '', model: String(at(r, cols.model)).trim(), tokens });
  }
  return sessionize(events);
}

/** Sessions for an export that has none: a new one after every gap of more than 30 minutes. */
export function sessionize(events) {
  events.sort((a, b) => a.t - b.t);
  let n = 0;
  let last = -Infinity;
  for (const e of events) {
    if (e.t - last > GAP) n++;
    last = e.t;
    e.session = `cursor-${n}`;
  }
  return events;
}

/**
 * Wait for a new Cursor usage CSV in Downloads: a .csv written after `since`,
 * not among `taken`, whose header is Cursor's. Resolves with its path, or null when the time is
 * up or the signal aborts (the person pressed Enter to skip). A new .csv that
 * is not Cursor's export is passed to `onOther` once, so the person hears why
 * nothing happened instead of watching the wait run out.
 */
export function watchDownloads(env, since, { timeoutMs = 180000, signal, onOther = () => {}, taken = new Set(), told = new Set() } = {}) {
  const dir = downloadsDir(env);
  return new Promise((resolve) => {
    let timer;
    const stop = (value) => {
      clearInterval(timer);
      clearTimeout(deadline);
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = () => stop(null);
    signal?.addEventListener('abort', onAbort);
    const deadline = setTimeout(() => stop(null), timeoutMs);
    timer = setInterval(() => {
      let names;
      try {
        names = fs.readdirSync(dir);
      } catch {
        return;
      }
      for (const n of names) {
        if (!n.toLowerCase().endsWith('.csv')) continue;
        const p = path.join(dir, n);
        if (taken.has(p)) continue;
        try {
          const st = fs.statSync(p);
          if (st.mtimeMs < since || st.size === 0) continue;
          // the header alone says whether it is Cursor's export
          const fd = fs.openSync(p, 'r');
          const head = Buffer.alloc(512);
          const got = fs.readSync(fd, head, 0, 512, 0);
          fs.closeSync(fd);
          const first = csvRows(head.subarray(0, got).toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/)[0] ?? '')[0];
          if (first && columns(first)) return stop(p);
          if (got > 0 && !told.has(n)) {
            told.add(n);
            onOther(n);
          }
        } catch {
          // still being written: try again on the next tick
        }
      }
    }, 1000);
  });
}

export function readCsvFile(file, range) {
  return parseCsv(fs.readFileSync(file, 'utf8'), range);
}

/**
 * Several exports (31 days each) as one: the same call downloaded twice (a
 * stretch opened again) counts once, and sessions run across the files.
 * Throws when a file cannot be read; a file that is not an export adds nothing.
 */
export function readCsvFiles(files, range) {
  const seen = new Set();
  const events = [];
  for (const file of files) {
    for (const e of readCsvFile(file, range) ?? []) {
      const key = `${e.t}|${e.model}|${e.tokens.input}|${e.tokens.output}|${e.tokens.cacheWrite}|${e.tokens.cacheRead}|${e.tokens.reasoning}`;
      if (seen.has(key)) continue;
      seen.add(key);
      events.push(e);
    }
  }
  return sessionize(events);
}
