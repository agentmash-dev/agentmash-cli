// Events from the readers -> the one WrappedData object the slides draw.
// Everything here is in the machine's local time: a day is its local
// calendar date, an hour its local hour (see time.mjs for why day arithmetic
// never touches a clock).
//
// An event is { agent, t (epoch ms), session, model, tokens } where tokens is
// { input, output, cacheWrite, cacheRead, reasoning } with no overlaps, or
// null when the agent's store had no counts (it still makes an active day and
// a session). `hourless` events (Claude Code's stats cache) count for days and
// totals but have no real time, so hours, sessions and switches skip them.

import fs from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { normalizeModel } from './models.mjs';
import { rankOf } from './rank.mjs';
import { dayOf, dayNumber, daysBetween, addDays, weekday, weekOf, startOfDay } from './time.mjs';
import { dayLabel } from './format.mjs';

const NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini CLI', antigravity: 'Antigravity' };
// the design's order, which settles a tie in tokens
const ORDER = ['claude-code', 'codex', 'cursor', 'gemini', 'antigravity'];
const GAP = 30 * 60 * 1000;

/** The design's seven looks for the three summary stories; one is picked per person. */
export const SEQUENCES = /** @type {const} */ ([
  ['bars', 'bars', 'bars'],
  ['bands', 'bands', 'bands'],
  ['light', 'light', 'light'],
  ['cards', 'cards', 'cards'],
  ['bars', 'bands', 'cards'],
  ['light', 'cards', 'bars'],
  ['cards', 'light', 'bands'],
]);

/**
 * The person's sequence: the first four bytes of sha256(seed), mod 7, so the
 * same person gets the same look on every run and every machine they sign in on.
 * @param {string} seed
 * @returns {[import('./types').StoryStyle, import('./types').StoryStyle, import('./types').StoryStyle]}
 */
export function styleOf(seed) {
  const n = createHash('sha256').update(String(seed)).digest().readUInt32BE(0);
  return /** @type {any} */ ([...SEQUENCES[n % SEQUENCES.length]]);
}

/** The seed when signed out: who and where, which stays put between runs. */
export function localSeed() {
  let user = '';
  try {
    user = os.userInfo().username;
  } catch {
    // no passwd entry (some containers): the host alone still picks the same look every run
  }
  return `${user}@${os.hostname()}`;
}

const CREW_PREFIX = 'agentmash-crew:';

/**
 * The crew's agent ids: from the bundle the package ships (cli/crew/, a copy
 * sync-hooks.mjs makes), else from the checkout's crew/catalog.json; none when
 * neither can be read.
 */
export function crewAgentIds() {
  for (const file of ['../crew/bundle.json', '../../crew/catalog.json']) {
    try {
      const list = JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8')).agents;
      const ids = (Array.isArray(list) ? list : []).map((a) => a?.name).filter((n) => typeof n === 'string' && n);
      if (ids.length) return new Set(ids);
    } catch {
      // not in this install: the next place, or no crew
    }
  }
  return new Set();
}

/**
 * Subagent launches -> counts by type, and the crew agent launched most. A crew
 * agent runs as 'agentmash-crew:<id>' from the plugin, or as the bare id when
 * the crew was installed into the repository: both count for the same id.
 * @param {string[]} launches one subagent_type per launch
 * @param {Set<string>} [crewIds]
 * @returns {import('./types').Subagents}
 */
export function subagentsOf(launches, crewIds) {
  const byType = new Map();
  for (const type of launches) inc(byType, type);
  const types = [...byType.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || (a.type < b.type ? -1 : 1));
  const ids = crewIds ?? (launches.length ? crewAgentIds() : new Set());
  const crew = new Map();
  for (const { type, count } of types) {
    const id = type.startsWith(CREW_PREFIX) ? type.slice(CREW_PREFIX.length) : ids.has(type) ? type : '';
    if (id) inc(crew, id, count);
  }
  let crewTop = null;
  for (const [id, count] of crew) {
    if (!crewTop || count > crewTop.count || (count === crewTop.count && id < crewTop.id)) crewTop = { id, name: id.split('-')[0], count };
  }
  return { total: launches.length, types, crewTop };
}

export const totalOf = (t) => (t ? t.input + t.output + t.cacheWrite + t.cacheRead + t.reasoning : 0);
const zero = () => ({ total: 0, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 });
const addTo = (acc, t) => {
  acc.input += t.input;
  acc.output += t.output;
  acc.cacheWrite += t.cacheWrite;
  acc.cacheRead += t.cacheRead;
  acc.reasoning += t.reasoning;
  acc.total += totalOf(t);
};
const inc = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
const rank = (a, b) => ORDER.indexOf(a) - ORDER.indexOf(b);

/** The key with the most in a Map or object of numbers; ties go to the design's agent order. */
function topOf(entries) {
  let best = null;
  let most = -1;
  for (const [k, v] of entries instanceof Map ? entries : Object.entries(entries)) {
    if (v > most || (v === most && best !== null && rank(k, best) < 0)) {
      best = k;
      most = v;
    }
  }
  return best;
}

/**
 * Ten cells shared out by largest remainder: each agent gets floor(share * 10)
 * and the cells left go to the biggest remainders. Biggest agent first.
 */
export function cellsOf(byAgent, count = 10) {
  const entries = Object.entries(byAgent).filter(([, v]) => v > 0);
  const sum = entries.reduce((s, [, v]) => s + v, 0);
  if (!sum) return [];
  const quota = entries.map(([k, v]) => ({ k, v, n: Math.floor((v / sum) * count), r: ((v / sum) * count) % 1 }));
  let left = count - quota.reduce((s, q) => s + q.n, 0);
  for (const q of [...quota].sort((a, b) => b.r - a.r || b.v - a.v || rank(a.k, b.k))) {
    if (left <= 0) break;
    q.n++;
    left--;
  }
  return quota.sort((a, b) => b.v - a.v || rank(a.k, b.k)).flatMap((q) => Array(q.n).fill(q.k));
}

/** Quartile cut points of a list of numbers (type 7, the spreadsheet default). */
export function quartiles(values) {
  const s = [...values].sort((a, b) => a - b);
  const at = (p) => {
    if (!s.length) return 0;
    const i = (s.length - 1) * p;
    const lo = Math.floor(i);
    return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
  };
  return [at(0.25), at(0.5), at(0.75)];
}

/**
 * Runs of consecutive active days, longest first (the later one first on a
 * tie, so "longest" is the one the person remembers).
 * @param {string[]} days sorted, unique
 */
export function runsOf(days) {
  const runs = [];
  for (const d of days) {
    const last = runs[runs.length - 1];
    if (last && dayNumber(d) === dayNumber(last.end) + 1) {
      last.end = d;
      last.days++;
    } else runs.push({ start: d, end: d, days: 1 });
  }
  return runs;
}

/**
 * Eras: runs of months with the same top agent. A month whose top agent
 * differs from the months around it for that one month only is a blip and
 * belongs to the era it interrupts; a run of two or more months starts an era.
 * @param {{ month: number, top: string }[]} months in order
 */
export function erasOf(months) {
  const runs = [];
  for (const m of months) {
    const last = runs[runs.length - 1];
    if (last && last.agent === m.top && last.to === m.month - 1) last.to = m.month;
    else runs.push({ agent: m.top, from: m.month, to: m.month });
  }
  // fold every one-month run into the era before it (or after it, at the start)
  const merged = [];
  for (const r of runs) {
    const single = r.from === r.to;
    const last = merged[merged.length - 1];
    if (single && last) last.to = r.to;
    else if (last && last.agent === r.agent) last.to = r.to;
    else merged.push({ ...r });
  }
  if (merged.length > 1 && merged[0].from === merged[0].to) {
    const [first, second] = merged;
    second.from = first.from;
    merged.shift();
  }
  // folding can leave two neighbours with the same agent
  const out = [];
  for (const r of merged) {
    const last = out[out.length - 1];
    if (last && last.agent === r.agent) last.to = r.to;
    else out.push(r);
  }
  return out;
}

/**
 * Which personality, in the spec's order: the first whose rule matches, else
 * the one whose threshold is nearest, each distance normalized by its threshold.
 */
export function personalityOf(s) {
  const fives = s.sharesAtFive;
  if (s.topAgentShare >= 0.85) return 'loyalist';
  if (s.nightShare >= 0.4) return 'night-owl';
  if (s.longestStreak >= 60 || s.activeDays >= 250) return 'marathoner';
  if (fives >= 4 || s.topAgentShare < 0.45) return 'polyglot';
  const distance = {
    loyalist: (0.85 - s.topAgentShare) / 0.85,
    'night-owl': (0.4 - s.nightShare) / 0.4,
    marathoner: Math.min((60 - s.longestStreak) / 60, (250 - s.activeDays) / 250),
    polyglot: Math.min((4 - fives) / 4, (s.topAgentShare - 0.45) / 0.45),
  };
  return Object.entries(distance).sort((a, b) => a[1] - b[1])[0][0];
}

/**
 * @param {object} input
 * @param {any[]} input.events
 * @param {string} input.startDay first day the period may start (Jan 1, or --since)
 * @param {string} input.endDay today
 * @param {Record<string, { source: string }>} input.sources what each agent was read from
 * @param {string | null} [input.user]
 * @param {number} [input.now] when the story was made (tests pin it)
 * @param {string[]} [input.launches] Claude Code's subagent launches, one subagent_type each
 * @param {import('./types').Words | null} [input.words] only when the person said yes to counting
 * @param {import('./types').AgentmashStats | null} [input.agentmash]
 * @param {string} [input.seed] what picks the story's look: the GitHub login, else this machine's user and host
 * @param {number | null} [input.firstUse] when the person started with agents (sources/first-use.mjs), epoch ms
 * @returns {import('./types').WrappedData | null} null when nothing was found in the period
 */
export function computeWrapped({ events: raw, startDay, endDay, sources = {}, user = null, now = Date.now(), launches = [], words = null, agentmash = null, seed, firstUse = null }) {
  const from = startOfDay(startDay);
  const to = startOfDay(addDays(endDay, 1));
  const events = [];
  for (const e of raw) {
    if (!(e.t >= from && e.t < to)) continue;
    events.push({ ...e, day: dayOf(e.t), total: e.tokens ? totalOf(e.tokens) : null });
  }
  if (!events.length) return null;
  events.sort((a, b) => a.t - b.t);

  // ── period ────────────────────────────────────────────────────────────
  const firstDay = events[0].day;
  const start = firstDay > startDay ? firstDay : startDay;
  const days = daysBetween(start, endDay);
  // tokens may start later than the period: the transcripts behind them are kept a month by default, the prompt logs behind the rest for good
  const tokenDay = events.find((e) => e.total > 0)?.day ?? start;
  const tokensSince = tokenDay > start ? tokenDay : start;
  const year = Number(endDay.slice(0, 4));
  // the first use, for the cover, only when it is earlier than the data on disk; one before the year the data starts in means
  // all of it. That is this year, unless --since goes further back
  const used = Number.isFinite(firstUse) ? dayOf(/** @type {number} */ (firstUse)) : null;
  const yearStart = `${start.slice(0, 4)}-01-01`;
  const allYear = used !== null && used < start && used < yearStart;
  const since = used !== null && used < start ? (allYear ? yearStart : used) : null;
  const period = {
    start,
    end: endDay,
    days,
    short: days < 300,
    sinceLabel: dayLabel(start),
    tokensSince,
    tokensSinceLabel: dayLabel(tokensSince),
    firstUse: since,
    // with its year when that is not the story's: "since Jan 9" said in January means this one
    firstUseLabel: since ? dayLabel(since) + (since.startsWith(`${year}-`) ? '' : `, ${since.slice(0, 4)}`) : null,
    allYear,
  };

  // ── per agent ─────────────────────────────────────────────────────────
  const total = zero();
  const agents = new Map();
  const sessionsOf = new Map(); // agent + session -> { first, last, tokens, times[] }
  for (const e of events) {
    let a = agents.get(e.agent);
    if (!a) agents.set(e.agent, (a = { tokens: zero(), counted: false, days: new Set(), first: e.day, last: e.day, sessions: new Set() }));
    if (e.tokens) {
      addTo(a.tokens, e.tokens);
      addTo(total, e.tokens);
      a.counted = true;
    }
    a.days.add(e.day);
    if (e.day < a.first) a.first = e.day;
    if (e.day > a.last) a.last = e.day;
    if (!e.hourless && e.session) {
      a.sessions.add(e.session);
      const key = `${e.agent}\u0000${e.session}`;
      let s = sessionsOf.get(key);
      if (!s) sessionsOf.set(key, (s = { agent: e.agent, tokens: 0, times: [] }));
      s.tokens += e.total ?? 0;
      s.times.push(e.t);
    }
  }

  // longest session: first to last event, a gap over 30 minutes splitting it;
  // hours with agents: every such piece's span, summed (hourless events have no session here)
  const longest = new Map();
  const biggest = new Map();
  let spanMs = 0;
  // sessions after midnight: pieces that began between 00:00 and 05:59 local time
  let nightSessions = 0;
  const night = (t) => new Date(t).getHours() < 6;
  for (const s of sessionsOf.values()) {
    s.times.sort((x, y) => x - y);
    let begin = s.times[0];
    let prev = s.times[0];
    let best = 0;
    if (night(begin)) nightSessions++;
    for (const t of s.times) {
      if (t - prev > GAP) {
        spanMs += prev - begin;
        begin = t;
        if (night(begin)) nightSessions++;
      }
      best = Math.max(best, t - begin);
      prev = t;
    }
    spanMs += prev - begin;
    longest.set(s.agent, Math.max(longest.get(s.agent) ?? 0, best));
    biggest.set(s.agent, Math.max(biggest.get(s.agent) ?? 0, s.tokens));
  }

  // ── per day and month ─────────────────────────────────────────────────
  const dayMap = new Map();
  const monthMap = new Map();
  for (const e of events) {
    let d = dayMap.get(e.day);
    if (!d) dayMap.set(e.day, (d = { tokens: 0, byAgent: {}, agents: new Set() }));
    d.agents.add(e.agent);
    d.byAgent[e.agent] = (d.byAgent[e.agent] ?? 0) + (e.total ?? 0);
    d.tokens += e.total ?? 0;
    if (e.total) {
      const month = Number(e.day.slice(5, 7)) - 1;
      let m = monthMap.get(month);
      if (!m) monthMap.set(month, (m = { tokens: 0, byAgent: {} }));
      m.tokens += e.total;
      m.byAgent[e.agent] = (m.byAgent[e.agent] ?? 0) + e.total;
    }
  }
  const activeDayList = [...dayMap.keys()].sort();
  const tokenDays = activeDayList.filter((d) => dayMap.get(d).tokens > 0);
  const [q1, q2, q3] = quartiles(tokenDays.map((d) => dayMap.get(d).tokens));
  const level = (v) => (v <= q1 ? 1 : v <= q2 ? 2 : v <= q3 ? 3 : 4);
  const daily = activeDayList.map((date) => {
    const d = dayMap.get(date);
    // a day with no counted tokens (sessions only) shows its agent at the smallest size
    const top = d.tokens > 0 ? topOf(d.byAgent) : [...d.agents].sort(rank)[0];
    return { date, tokens: d.tokens, byAgent: d.byAgent, top, level: d.tokens > 0 ? level(d.tokens) : 1 };
  });
  const topByDay = new Map(daily.map((d) => [d.date, d.top]));

  const months = [...monthMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([month, m]) => ({ month, tokens: m.tokens, byAgent: m.byAgent, top: topOf(m.byAgent), cells: cellsOf(m.byAgent) }));
  const monthsWon = new Map();
  for (const m of months) inc(monthsWon, m.top);

  // ── agents, ranked ────────────────────────────────────────────────────
  const counted = total.total;
  const agentList = [...agents.entries()]
    .map(([id, a]) => ({
      id,
      name: NAMES[id] ?? id,
      logo: id,
      source: sources[id] ?? '',
      tokens: a.counted ? a.tokens.total : null,
      share: a.counted && counted ? a.tokens.total / counted : 0,
      breakdown: a.counted ? a.tokens : null,
      sessions: a.sessions.size,
      activeDays: a.days.size,
      firstDay: a.first,
      lastDay: a.last,
      longestSessionMs: longest.get(id) ?? 0,
      biggestSessionTokens: biggest.get(id) ?? 0,
      monthsWon: monthsWon.get(id) ?? 0,
    }))
    .sort((a, b) => (b.tokens ?? -1) - (a.tokens ?? -1) || rank(a.id, b.id));

  // ── models and families ───────────────────────────────────────────────
  const modelMap = new Map();
  const familyMap = new Map();
  for (const e of events) {
    if (!e.total) continue;
    const n = normalizeModel(e.model, e.agent);
    // one model reached through two agents is one model: keyed by its display name
    let m = modelMap.get(n.name);
    if (!m) modelMap.set(n.name, (m = { ...n, tokens: 0, byAgent: new Map(), first: e.day, last: e.day }));
    m.tokens += e.total;
    inc(m.byAgent, e.agent, e.total);
    if (e.day < m.first) m.first = e.day;
    if (e.day > m.last) m.last = e.day;
    let f = familyMap.get(n.family);
    if (!f) familyMap.set(n.family, (f = { id: n.family, name: n.familyName, logo: n.logo, tokens: 0, weeks: new Set() }));
    f.tokens += e.total;
    f.weeks.add(weekOf(e.day));
  }
  const models = [...modelMap.values()]
    .filter((m) => m.name !== 'unknown' || modelMap.size === 1)
    .map((m) => ({
      id: m.key,
      name: m.name,
      family: m.family,
      familyName: m.familyName,
      logo: m.logo,
      tokens: m.tokens,
      share: counted ? m.tokens / counted : 0,
      topAgent: topOf(m.byAgent),
      firstDay: m.first,
      lastDay: m.last,
    }))
    .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const families = [...familyMap.values()]
    .map((f) => ({ id: f.id, name: f.name, logo: f.logo, tokens: f.tokens, share: counted ? f.tokens / counted : 0, weeks: f.weeks.size }))
    .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));

  // ── weeks, months, weekdays ───────────────────────────────────────────
  const weeks = Math.floor((weekOf(endDay) - weekOf(start)) / 7) + 1;
  const busiestMonth = months.length ? months.reduce((a, b) => (b.tokens > a.tokens ? b : a)).month : null;
  const off = new Array(7).fill(0);
  const tokensByWeekday = new Array(7).fill(0);
  for (let n = dayNumber(start); n <= dayNumber(endDay); n++) {
    const day = addDays(start, n - dayNumber(start));
    const w = weekday(day);
    const d = dayMap.get(day);
    if (!d) off[w]++;
    else tokensByWeekday[w] += d.tokens;
  }
  // the weekday with the most days off; on a tie, the one with the fewest tokens
  let restWeekday = null;
  for (let w = 0; w < 7; w++) {
    if (restWeekday === null || off[w] > off[restWeekday] || (off[w] === off[restWeekday] && tokensByWeekday[w] < tokensByWeekday[restWeekday])) restWeekday = w;
  }

  // ── hours ─────────────────────────────────────────────────────────────
  const hourTokens = new Array(24).fill(0);
  const hourByAgent = {};
  let latestNightMinute = null;
  for (const e of events) {
    if (e.hourless) continue;
    const d = new Date(e.t);
    const h = d.getHours();
    if (h < 6) latestNightMinute = Math.max(latestNightMinute ?? 0, h * 60 + d.getMinutes());
    if (!e.total) continue;
    hourTokens[h] += e.total;
    (hourByAgent[e.agent] ??= new Array(24).fill(0))[h] += e.total;
  }
  const hourSum = hourTokens.reduce((s, v) => s + v, 0);
  const peak = hourTokens.indexOf(Math.max(...hourTokens));
  // the quietest hour: fewest tokens; among equals, the one farthest round the dial from the peak
  let quietest = 0;
  const dist = (h) => Math.min(Math.abs(h - peak), 24 - Math.abs(h - peak));
  for (let h = 0; h < 24; h++) {
    if (hourTokens[h] < hourTokens[quietest] || (hourTokens[h] === hourTokens[quietest] && dist(h) > dist(quietest))) quietest = h;
  }
  const hourTop = hourTokens.map((v, h) => {
    if (!v) return null;
    const by = {};
    for (const [a, arr] of Object.entries(hourByAgent)) by[a] = arr[h];
    return topOf(by);
  });
  const nightShare = hourSum ? hourTokens.slice(0, 6).reduce((s, v) => s + v, 0) / hourSum : 0;

  // ── streaks ───────────────────────────────────────────────────────────
  const runs = runsOf(activeDayList);
  const withDays = (r) => (r ? { ...r, perDay: Array.from({ length: r.days }, (_, i) => topByDay.get(addDays(r.start, i))) } : null);
  const byLength = [...runs].sort((a, b) => b.days - a.days || dayNumber(b.end) - dayNumber(a.end));
  const lastRun = runs[runs.length - 1];
  // the current streak is alive while today or yesterday is active (today may not have started yet)
  const current = lastRun && dayNumber(endDay) - dayNumber(lastRun.end) <= 1 ? lastRun : null;
  const streaks = { longest: withDays(byLength[0] ?? null), current: withDays(current), runnerUp: withDays(byLength[1] ?? null) };

  // ── switches between agents ───────────────────────────────────────────
  const pairCounts = new Map();
  let switches = 0;
  let prev = null;
  for (const e of events) {
    if (e.hourless) continue;
    if (prev && prev !== e.agent) {
      switches++;
      const [a, b] = [prev, e.agent].sort(rank);
      inc(pairCounts, `${a}|${b}`);
    }
    prev = e.agent;
  }
  const pairs = [...pairCounts.entries()]
    .map(([k, count]) => {
      const [a, b] = k.split('|');
      return { a, b, count };
    })
    .sort((x, y) => y.count - x.count || rank(x.a, y.a) || rank(x.b, y.b));

  // ── eras and the flip day ─────────────────────────────────────────────
  const eras = erasOf(months);
  let flipDay = null;
  if (eras.length > 1) {
    const last = eras[eras.length - 1];
    const first = `${year}-${String(last.from + 1).padStart(2, '0')}-01`;
    // the first day of the last era on which its agent led the 7 days ending that day
    for (let day = first > start ? first : start; day <= endDay; day = addDays(day, 1)) {
      const window = {};
      for (let i = 0; i < 7; i++) {
        const d = dayMap.get(addDays(day, -i));
        if (d) for (const [a, v] of Object.entries(d.byAgent)) window[a] = (window[a] ?? 0) + v;
      }
      if (topOf(window) === last.agent && window[last.agent] > 0) {
        flipDay = day;
        break;
      }
    }
  }

  // ── records and personality ───────────────────────────────────────────
  const biggestDay = tokenDays.length ? tokenDays.reduce((a, b) => (dayMap.get(b).tokens > dayMap.get(a).tokens ? b : a)) : null;
  const avgDayTokens = tokenDays.length ? Math.round(counted / tokenDays.length) : 0;
  const top = agentList.find((a) => a.tokens != null) ?? agentList[0];
  const stats = {
    topAgent: top.id,
    topAgentShare: top.share,
    switchDays: daily.filter((d) => Object.keys(d.byAgent).length > 1).length,
    favoriteFamily: families[0]?.name ?? '',
    nightShare,
    peakHour: peak,
    latestNightMinute,
    longestStreak: streaks.longest?.days ?? 0,
    activeDays: activeDayList.length,
    busiestVsAverage: biggestDay && avgDayTokens ? Math.round((dayMap.get(biggestDay).tokens / avgDayTokens) * 10) / 10 : 1,
    agentsUsed: agentList.length,
    modelsTried: models.length,
    biggestShare: top.share,
  };
  const type = personalityOf({ ...stats, sharesAtFive: agentList.filter((a) => a.share >= 0.05).length });

  return {
    year,
    hours: Math.round(spanMs / 360000) / 10,
    subagents: subagentsOf(launches),
    words,
    agentmash,
    style: styleOf(seed ?? (user ? user.toLowerCase() : localSeed())),
    period,
    total,
    sessions: agentList.reduce((s, a) => s + a.sessions, 0),
    activeDays: activeDayList.length,
    agents: agentList,
    models,
    families,
    daily,
    weeks,
    busiestMonth,
    restWeekday,
    weekdays: tokensByWeekday,
    nightSessions,
    hourly: { tokens: hourTokens, byAgent: hourByAgent, top: hourTop, peak, quietest, nightShare, latestNightMinute },
    streaks,
    switches: { total: switches, pairs },
    months,
    eras,
    flipDay,
    personality: { type, stats },
    // "top n%": Claude Code's dollars a day at list prices against Anthropic's published spread (rank.mjs), an estimate
    rank: rankOf(events, normalizeModel),
    records: {
      avgDayTokens,
      biggestDay: biggestDay ? { date: biggestDay, tokens: dayMap.get(biggestDay).tokens } : null,
      biggestSessionTokens: Math.max(0, ...biggest.values()),
    },
    meta: { user, generatedAt: new Date(now).toISOString(), sample: false },
  };
}
