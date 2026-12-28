// `npx agentmash wrapped`: find the coding agents on this machine, ask once per
// agent before reading anything, count, write the story as one HTML file and
// open it. Every question is one keypress with Enter taking the default; any
// failure is one sentence and the run goes on with what it has. Loaded only
// when this command runs (agentmash.mjs imports it lazily).

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { realEnv, claudeRoots, claudeConfigs, claudeSettings, outputDir, tilde } from './paths.mjs';
import { dayOf, startOfDay, endOfDay, dayNumber } from './time.mjs';
import { commas, dayLabel, plural } from './format.mjs';
import { createWordCounter } from './words.mjs';
import * as claude from './sources/claude.mjs';
import * as codex from './sources/codex.mjs';
import * as gemini from './sources/gemini.mjs';
import * as antigravity from './sources/antigravity.mjs';
import * as cursor from './sources/cursor.mjs';
import { readLedger, ledgerFile, ledgerSessions, mergeLedger } from './sources/ledger.mjs';
import { firstUse } from './sources/first-use.mjs';
import { githubAvatar } from './sources/avatar.mjs';
import { sendRun } from './ping.mjs';

const LOCAL = [claude, codex, gemini, antigravity];
const USAGE = 'npx agentmash wrapped [--yes] [--no-open] [--out <dir>] [--json] [--since <yyyy-mm-dd>] [--words | --no-words] [--sample]';
// The agents whose readers can hand over the person's own prompts (words.mjs)
const PROMPT_SOURCES = new Set([claude.id, codex.id]);
export const WORDS_QUESTION = 'count the words you typed to your agents? it stays on this machine. only your top word and three phrases go into the story';
// GET /api/v1/wrapped runs beside the counting: past this it is dropped, and the story goes on without it
const AGENTMASH_TIMEOUT_MS = 3000;
// Claude Code deletes transcripts after cleanupPeriodDays (30 by default):
// under this much history, offer to keep a year for next time
const SHORT_HISTORY_DAYS = 60;
const KEEP_DAYS = 400;

/** One sentence, the person's to act on. */
class Said extends Error {}

function parse(argv) {
  // words: null asks, true and false are --words and --no-words (the last one given wins)
  const o = { yes: false, open: true, out: null, json: false, since: null, sample: false, team: false, words: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i];
      if (!v || v.startsWith('--')) throw new Said(`${a.split('=')[0]} needs a value: ${USAGE}`);
      return v;
    };
    if (a === '--yes' || a === '-y') o.yes = true;
    else if (a === '--no-open') o.open = false;
    else if (a === '--json') o.json = true;
    else if (a === '--sample') o.sample = true;
    else if (a === '--words') o.words = true;
    else if (a === '--no-words') o.words = false;
    else if (a === '--out' || a.startsWith('--out=')) o.out = value();
    else if (a === '--since' || a.startsWith('--since=')) o.since = value();
    else if (a === 'team' && i === 0) o.team = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Said(`unknown option for wrapped: ${a}. ${USAGE}`);
  }
  if (o.since && !/^\d{4}-\d{2}-\d{2}$/.test(o.since)) throw new Said(`--since takes a date like 2026-03-01, not ${o.since}`);
  return o;
}

/** Colour only for a person at a terminal, and never with NO_COLOR. */
function palette(stream) {
  const on = Boolean(stream.isTTY) && !process.env.NO_COLOR;
  const paint = (code) => (s) => (on ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return { bold: paint(1), dim: paint(2), green: paint(32), yellow: paint(33) };
}

/**
 * Ctrl+C leaves at any point: the terminal gets its cursor and cooked mode
 * back, and the process ends without a trace (130, the shell's code for it).
 */
function onInterrupt(out) {
  const leave = () => {
    try {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
    } catch {
      // the terminal went away: nothing to give back
    }
    out.write('\x1b[?25h\n');
    process.exit(130);
  };
  process.on('SIGINT', leave);
  return leave;
}

/**
 * Y/n with one keypress: y or n, Enter for the default. Under --yes, or
 * without a terminal, the default is the answer and nothing waits.
 * io.stdin is the terminal's (process.stdin unless a test hands in its own).
 * @param {{ out: { write(s: string): unknown }, c: Record<string, (s: string) => string>, auto: boolean, leave: () => void, stdin?: any }} io
 * @param {string} question
 * @param {boolean} yesByDefault
 * @param {string} [hint] what follows the question: Y/n or y/N by the default
 * @returns {Promise<boolean>}
 */
export function ask(io, question, yesByDefault, hint = yesByDefault ? 'Y/n' : 'y/N') {
  const { out, c } = io;
  if (io.auto) {
    out.write(`  ${question} ${c.dim(hint)} ${c.dim(yesByDefault ? 'yes' : 'no')}\n`);
    return Promise.resolve(yesByDefault);
  }
  out.write(`  ${question} ${c.dim(hint)} `);
  return new Promise((resolve) => {
    const stdin = io.stdin ?? process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const done = (answer) => {
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      out.write(`${c.dim(answer ? 'yes' : 'no')}\n`);
      resolve(answer);
    };
    // a chunk can hold more than one key (fast typing, a paste): the first that answers counts
    const onKey = (chunk) => {
      for (const key of String(chunk)) {
        if (key === '\u0003') return io.leave();
        if (key === '\r' || key === '\n') return done(yesByDefault);
        if (key === 'y' || key === 'Y') return done(true);
        if (key === 'n' || key === 'N') return done(false);
      }
    };
    stdin.on('data', onKey);
  });
}

/** The counting line: a ten-cell bar while reading, the total once done. */
function meter(io) {
  const { out, c } = io;
  let shown = -1;
  const draw = (share, tail = '') => {
    const cells = Math.round(Math.max(0, Math.min(1, share)) * 10);
    if (cells === shown && !tail) return;
    shown = cells;
    const bar = '█'.repeat(cells) + c.dim('░'.repeat(10 - cells));
    if (out.isTTY) out.write(`\r\x1b[2K  Counting  ${bar}${tail}`);
  };
  return {
    update: (share) => draw(share),
    finish(tokens) {
      const line = `  Counting  ${'█'.repeat(10)}  ${commas(tokens)} tokens`;
      out.write(out.isTTY ? `\r\x1b[2K${line}\n` : `${line}\n`);
    },
  };
}

/**
 * @param {string[]} argv the words after `wrapped`
 * @param {{ openBrowser: (url: string) => void, signedIn: () => boolean, user: () => string | null, login: () => Promise<void>, env?: import('./paths.mjs').Env, today?: string }} ctx
 */
export async function cmdWrapped(argv, ctx) {
  let opts;
  try {
    opts = parse(argv);
  } catch (err) {
    if (!(err instanceof Said)) throw err;
    process.stderr.write(`  ${err.message}\n`);
    process.exitCode = 1;
    return;
  }
  // with --json the data is the output: everything said goes to stderr
  const out = opts.json ? process.stderr : process.stdout;
  const c = palette(out);
  if (opts.help) {
    out.write(`\n  ${USAGE}\n\n  Your year with coding agents, counted on this machine, as a story in your browser.\n\n`);
    return;
  }
  if (opts.team) {
    out.write('\n  Team Wrapped is on its way. For now, npx agentmash wrapped makes your own.\n\n');
    return;
  }
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  if (!interactive && !opts.yes && !opts.sample) {
    out.write('Run npx agentmash wrapped in a terminal to answer its questions, or npx agentmash wrapped --yes to read every agent it finds.\n');
    return;
  }
  const leave = onInterrupt(out);
  const io = { out, c, auto: opts.yes || !interactive, leave, interactive, open: ctx.openBrowser };
  try {
    await run(opts, io, ctx);
  } catch (err) {
    // never a stack trace: one sentence, and what to do
    const what = err instanceof Said ? err.message : `Something went wrong while making your story (${err?.message ?? err}). Run it again, or npx agentmash wrapped --sample shows the story with sample data.`;
    out.write(`\n  ${what}\n\n`);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', leave);
  }
}

async function run(opts, io, ctx) {
  const { out, c } = io;
  const env = ctx.env ?? realEnv();
  const today = ctx.today ?? dayOf(Date.now());
  const year = Number(today.slice(0, 4));
  out.write(`\n  ${c.bold(`agentmash wrapped ${year}`)}\n\n`);

  let data;
  if (opts.sample) {
    const { sampleData } = await import('./sample.mjs');
    data = sampleData();
  } else {
    data = await collect(opts, io, ctx, env, today);
    if (!data) return;
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }

  const dir = path.resolve(opts.out ?? outputDir(env, data.year));
  const file = await write(dir, data);
  if (!opts.sample) out.write('\n');
  if (opts.open) {
    ctx.openBrowser(pathToFileURL(file).href);
    out.write(`  ${c.bold('Your story is ready, it just opened in your browser')}\n`);
  } else {
    out.write(`  ${c.bold('Your story is ready')}\n`);
  }
  out.write(`  ${tilde(env, file)}\n\n`);

  if (opts.sample) return;
  // one run, told to agentmash.dev (ping.mjs) while the last questions are asked; it never holds the story up
  const told = sendRun({
    env,
    server: env.vars.AGENTMASH_SERVER || readSignIn()?.url || 'https://agentmash.dev',
    version: ctx.version?.() ?? '',
    agents: data.agents.length,
  });
  await afterStory(io, ctx, env, data);
  await told;
}

/** Detect, ask, read and count. null when there is nothing to show (already said). */
async function collect(opts, io, ctx, env, today) {
  const { out, c } = io;
  const startDay = opts.since ?? `${today.slice(0, 4)}-01-01`;
  if (dayNumber(startDay) > dayNumber(today)) throw new Said(`--since ${opts.since} is after today, so there is nothing to count yet.`);
  const range = { start: startOfDay(startDay), end: endOfDay(today) };

  // ── what is here, from names and dates only ───────────────────────────
  // agentmash's own usage ledger (sources/ledger.mjs), counts only: each reader says which of its sessions are gone from its files
  const ledger = readLedger(env);
  const found = await Promise.all(
    LOCAL.map(async (source) => {
      try {
        return { source, ...(await source.detect(env, range, ledgerSessions(ledger, source.id, range))) };
      } catch {
        return { source, installed: false };
      }
    })
  );
  const present = new Map([[claude.id, claude.topSessions(env)]]);
  const cursorHere = (() => {
    try {
      return cursor.detect(env).installed;
    } catch {
      return false;
    }
  })();
  const listed = found.filter((f) => f.installed);
  if (!listed.length && !cursorHere) {
    out.write('  No coding agent has left any history on this machine yet. Use Claude Code, Codex, Gemini CLI, Antigravity or Cursor for a while, then run this again.\n\n');
    return null;
  }
  out.write(`  ${c.bold('Found on this machine')}\n`);
  for (const f of listed) {
    const name = f.source.name.padEnd(15);
    if (f.sessions > 0) out.write(`  ${c.green('✓')} ${name}${plural(f.sessions, 'session')} since ${dayLabel(dayOf(f.since))}\n`);
    else out.write(`  ${c.dim('○')} ${name}${c.dim('no history yet')}\n`);
  }
  if (cursorHere) out.write(`  ${c.dim('○')} ${'Cursor'.padEnd(15)}${c.dim('your usage lives in your Cursor account')}\n`);
  out.write('\n');

  // ── one question per agent ────────────────────────────────────────────
  const chosen = [];
  for (const f of listed) {
    if (f.sessions > 0 && (await ask(io, `Read your ${f.source.name} stats?`, true))) chosen.push(f);
  }
  const withCursor = cursorHere && (await ask(io, 'Connect Cursor through your Cursor session?', true));
  if (!chosen.length && !withCursor) {
    out.write('\n  Nothing was read, so there is no story this time. Run it again and say yes to an agent.\n\n');
    return null;
  }
  // ── the words of the person's prompts: one more question, default no ──
  const counter = (await wantWords(opts, io, chosen)) ? createWordCounter() : null;
  out.write('\n');

  // ── read the local agents while Cursor is being asked ─────────────────
  const total = chosen.reduce((s, f) => s + (f.bytes || 1), 0) || 1;
  const doneBy = new Map();
  const bar = meter(io);
  let drawing = false;
  const progress = (source) => (done) => {
    doneBy.set(source.id, done);
    if (drawing) bar.update([...doneBy.values()].reduce((s, v) => s + v, 0) / total);
  };
  const notes = [];
  const sources = {};
  // the person's agentmash numbers, asked for beside the counting so they cost no time
  const year = Number(today.slice(0, 4));
  const signIn = process.env.AGENTMASH_DISABLE === '1' ? null : readSignIn();
  const numbers = signIn ? agentmashStats(signIn, year) : Promise.resolve(null);
  const reading = Promise.all(
    chosen.map(async (f) => {
      try {
        // a reader reads prompt lines at all only when handed somewhere to put them
        const readOpts = counter && PROMPT_SOURCES.has(f.source.id) ? { prompts: counter.add } : undefined;
        const result = await f.source.read(env, range, progress(f.source), readOpts);
        if (result.note) notes.push(result.note);
        sources[f.source.id] = sourceLabel(env, f.source.id);
        return result;
      } catch {
        notes.push(`${f.source.name} could not be read, so the story goes on without it`);
        return { events: [] };
      }
    })
  );

  let cursorEvents = [];
  if (withCursor) {
    const got = await readCursor(opts, io, env, range);
    cursorEvents = got.events;
    if (got.note) notes.push(got.note);
    if (got.events.length) sources.cursor = got.label;
  }

  drawing = true;
  bar.update([...doneBy.values()].reduce((s, v) => s + v, 0) / total);
  // keys pressed while counting would echo into the bar: take them, and still leave on Ctrl+C
  const release = swallowKeys(io);
  const results = await reading;
  // settled already unless the counting took under its timeout
  const stats = await numbers;
  release();
  let events = cursorEvents;
  for (const r of results) events = events.concat(r.events);
  // the usage ledger: the sessions whose files the agents deleted, each counted once
  const merged = mergeLedger(events, ledger, new Set(chosen.map((f) => f.source.id)), range, present);
  events = merged.events;
  for (const id of merged.filled) sources[id] = [sources[id], tilde(env, ledgerFile(env))].filter(Boolean).join(', ');
  // Claude Code's stats cache: days its transcripts no longer cover, never double counted
  const cache = results.flatMap((r) => r.extra ?? []);
  if (cache.length) {
    const covered = new Set(events.filter((e) => e.agent === 'claude-code').map((e) => dayOf(e.t)));
    for (const row of cache) {
      if (covered.has(row.day)) continue;
      const [y, m, d] = row.day.split('-').map(Number);
      events.push({ agent: 'claude-code', t: new Date(y, m - 1, d, 12).getTime(), session: '', model: row.model, tokens: { input: row.tokens, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 }, hourless: true });
    }
  }
  // Claude Code's own config: each project's last session, only the ones none of the above has (claude.mjs configOnly)
  let configured = [];
  if (chosen.some((f) => f.source.id === claude.id)) {
    const known = new Set(present.get(claude.id));
    const cacheDays = new Set();
    for (const e of events) {
      if (e.agent !== claude.id) continue;
      if (e.session) known.add(e.session);
      if (e.hourless) cacheDays.add(dayOf(e.t));
    }
    configured = claude.configOnly(claude.readConfigSessions(env, range), known, cacheDays);
    if (configured.length) {
      const files = claudeConfigs(env).filter((f) => fs.existsSync(f));
      sources[claude.id] = [sources[claude.id], ...files.map((f) => tilde(env, f))].filter(Boolean).join(', ');
      events = events.concat(configured);
    }
  }

  // the prompt logs: activity before each chosen agent's first transcript or ledger session (the config's never move it), so the story reaches back as far as the agent's own log does
  const { promptTimes, logEvents } = await import('./sources/logs.mjs');
  const logs = promptTimes(env, range);
  for (const f of chosen) {
    const times = logs[f.source.id];
    if (!times) continue;
    const first = events.reduce((min, e) => (e.agent === f.source.id && !e.fromConfig && e.t < min ? e.t : min), Infinity);
    const logged = logEvents(f.source.id, times, first);
    // a prompt inside a config session's span is that session's own
    events = events.concat(f.source.id === claude.id ? claude.intoConfig(logged, configured) : logged);
  }

  // one subagent_type per launch, from Claude Code's reader
  const launches = results.flatMap((r) => r.launches ?? []);

  // when the person started, from Claude Code's config (two dates and nothing else), for the cover
  const started = chosen.some((f) => f.source.id === claude.id) ? firstUse(env) : null;

  const { computeWrapped, totalOf } = await import('./metrics.mjs');
  const data = computeWrapped({ events, startDay, endDay: today, sources, user: ctx.user?.() ?? null, launches, firstUse: started });
  bar.finish(data ? data.total.total : events.reduce((s, e) => s + totalOf(e.tokens), 0));
  if (data) {
    // only counts leave the counter: the top word, three phrases and how many prompts
    data.words = counter ? counter.result() : null;
    data.agentmash = stats;
    // the share card's picture: the signed-in person's GitHub avatar, in the story itself
    data.meta.avatar = data.meta.user ? await githubAvatar(data.meta.user) : null;
    if (stats) out.write(`  read your agentmash numbers from ${hostOf(signIn.url)}\n`);
  }
  for (const note of notes) out.write(`  ${c.yellow('!')} ${note}\n`);
  if (!data) {
    out.write(`\n  None of the agents you picked has any usage since ${dayLabel(startDay)}, so there is no story yet. Run it again after a few sessions.\n\n`);
    return null;
  }
  return data;
}

/**
 * Whether to count the words of the person's prompts. --words and --no-words
 * answer it; else one question, asked only when an agent whose prompts can be
 * read was picked, whose default (Enter, --yes, no terminal) is no.
 * @param {{ words: boolean | null }} opts
 * @param {Parameters<typeof ask>[0]} io
 * @param {{ source: { id: string } }[]} chosen the agents the person said yes to
 * @returns {Promise<boolean>}
 */
export async function wantWords(opts, io, chosen) {
  if (!chosen.some((f) => PROMPT_SOURCES.has(f.source.id))) return false;
  if (opts.words !== null && opts.words !== undefined) return opts.words;
  return ask(io, WORDS_QUESTION, false, '[y/N]');
}

/**
 * This machine's agentmash sign-in, { url, token }, from where the rest of
 * the CLI keeps it (~/.agentmash/user.json, under AGENTMASH_HOME when set);
 * null when signed out. The token stays in memory and goes only into the
 * request below.
 * @returns {{ url: string, token: string } | null}
 */
export function readSignIn() {
  try {
    const file = path.join(process.env.AGENTMASH_HOME || os.homedir(), '.agentmash', 'user.json');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof parsed?.token !== 'string' || !parsed.token || typeof parsed?.url !== 'string' || !parsed.url) return null;
    return { url: parsed.url.replace(/\/+$/, ''), token: parsed.token };
  } catch {
    return null;
  }
}

/**
 * The person's own agentmash numbers for a year, from the server this machine
 * signed in to: GET /api/v1/wrapped?year=<year> with the sign-in in the
 * headers every other CLI call sends it in (agentmash.mjs api()), nothing
 * else sent. { collisions, chatMentions } from a 200 of the right shape for
 * that year; null for any other status, a redirect (it would carry the
 * sign-in elsewhere), a body of another shape, a network error or the
 * timeout. Never throws, and says nothing.
 * @param {{ url: string, token: string }} signIn
 * @param {number} year
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<import('./types').AgentmashStats | null>}
 */
export async function agentmashStats(signIn, year, { timeoutMs = AGENTMASH_TIMEOUT_MS } = {}) {
  try {
    // Node gives each address 250 ms to connect by default; a server a continent away needs longer (agentmash.mjs)
    net.setDefaultAutoSelectFamilyAttemptTimeout?.(Math.max(250, Math.floor(timeoutMs / 2)));
  } catch {
    // a Node without the knob has no such default either
  }
  try {
    const res = await fetch(`${signIn.url}/api/v1/wrapped?year=${year}`, {
      method: 'GET',
      headers: { 'x-agentmash-room': '', 'x-agentmash-user': signIn.token, connection: 'close' },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return statsOf(JSON.parse(await res.text()), year);
  } catch {
    return null;
  }
}

/**
 * The two counts from GET /api/v1/wrapped's answer, or null unless it is
 * {"year": <the year asked>, "collisions": <count>, "chatMentions": <count>}.
 * @param {unknown} body
 * @param {number} year
 * @returns {import('./types').AgentmashStats | null}
 */
export function statsOf(body, year) {
  const count = (v) => Number.isSafeInteger(v) && v >= 0;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { year: y, collisions, chatMentions } = /** @type {Record<string, unknown>} */ (body);
  if (y !== year || !count(collisions) || !count(chatMentions)) return null;
  return { collisions: /** @type {number} */ (collisions), chatMentions: /** @type {number} */ (chatMentions) };
}

/** agentmash.dev from https://agentmash.dev, for the line that says where the numbers came from. */
function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'agentmash';
  }
}

function swallowKeys(io) {
  if (!io.interactive) return () => {};
  const stdin = process.stdin;
  const onKey = (chunk) => {
    if (String(chunk).includes('\u0003')) io.leave();
  };
  stdin.setRawMode(true);
  stdin.resume();
  stdin.on('data', onKey);
  return () => {
    stdin.off('data', onKey);
    stdin.setRawMode(false);
    stdin.pause();
  };
}

function sourceLabel(env, id) {
  if (id === 'claude-code') {
    const root = claudeRoots(env).find((r) => fs.existsSync(r));
    return root ? tilde(env, root) : '~/.claude/projects';
  }
  if (id === 'codex') return tilde(env, path.join(env.vars.CODEX_HOME || path.join(env.home, '.codex'), 'sessions'));
  if (id === 'gemini') return '~/.gemini/tmp';
  if (id === 'antigravity') return 'antigravity, local db';
  return '';
}

/**
 * Cursor: the stored sign-in first, without a word unless it fails; then the
 * Export button's own link (the dashboard offers the current month only, the
 * link 31 days at most), opened in the browser where the person is signed in
 * for each 31 days of the period from the newest, each download picked up from
 * Downloads (the first waited for up to three minutes, the next ones 30
 * seconds each; o opens the current link again, Enter goes on with what came
 * in). Without a person at the terminal the second route cannot happen, and
 * the line says so.
 */
async function readCursor(opts, io, env, range) {
  const { out, c } = io;
  const stored = await cursor.storedToken(env).catch(() => ({ token: null }));
  if (stored.token) {
    try {
      const events = await cursor.fetchUsage(stored, range);
      return { events, label: 'cursor.com, your session' };
    } catch {
      // the CSV route below
    }
  }
  if (!io.interactive) return { events: [], note: 'Cursor was skipped: its usage needs one click in your browser, so run this in a terminal to add it' };
  const since = Date.now() - 2000;
  const windows = cursor.exportWindows(range);
  const n = windows.length;
  let at = 0;
  if (opts.open) {
    io.open(windows[0].url);
    out.write(`  ${c.bold('Your Cursor usage is downloading in your browser, 31 days at a time, we pick each file up from Downloads')}\n`);
    out.write(`  ${c.dim(`no download? sign in at ${cursor.DASHBOARD}, then press o to open it again`)}\n`);
  } else {
    out.write(`  ${c.bold('Open these links where you are signed in to Cursor, we pick each CSV up from Downloads')}\n`);
    for (const w of windows) out.write(`  ${w.url}\n`);
  }
  out.write(`  ${c.dim('waiting up to 3 minutes for the first, Enter goes on with what came in')}\n`);
  const stop = new AbortController();
  const stdin = process.stdin;
  const onKey = (chunk) => {
    const key = String(chunk);
    if (key.includes('\u0003')) return io.leave();
    if (/[\r\n]/.test(key)) return stop.abort();
    if (opts.open && /^o$/i.test(key) && at < n) io.open(windows[at].url);
  };
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  stdin.on('data', onKey);
  const files = [];
  const taken = new Set();
  const told = new Set();
  let missed = 0;
  const counted = () => (out.isTTY ? `\r\x1b[2K  ${c.green('✓')} ${files.length} of ${n}` : '');
  try {
    // the newest stretch first: once it comes in, the browser is signed in, and the rest follow it,
    // each opened when the one before is in (or did not come within 30 seconds)
    for (; at < n && !stop.signal.aborted; at++) {
      if (at > 0 && opts.open) io.open(windows[at].url);
      const file = await cursor.watchDownloads(env, since, {
        signal: stop.signal,
        taken,
        told,
        timeoutMs: files.length ? 30000 : 180000,
        onOther: (name) => out.write(`${out.isTTY && files.length ? '\n' : ''}  ${c.dim(`${name} is not Cursor's usage export, still waiting`)}\n`),
      });
      if (!file) {
        // nothing at all, or two stretches in a row that did not come (older than Cursor keeps): stop here
        if (!files.length || ++missed >= 2) break;
        continue;
      }
      missed = 0;
      files.push(file);
      taken.add(file);
      out.write(counted());
    }
  } finally {
    stdin.off('data', onKey);
    stdin.setRawMode(false);
    stdin.pause();
  }
  if (!files.length) return { events: [], note: 'Cursor was skipped, no usage CSV came in; run this again once you have it' };
  out.write(out.isTTY ? `${counted()}${files.length < n ? c.dim(', the rest did not come in') : ''}\n\n` : `  ✓ ${files.length} of ${n} Cursor exports\n\n`);
  try {
    return { events: cursor.readCsvFiles(files, range), label: 'cursor.com, usage csv' };
  } catch {
    return { events: [], note: `Cursor's CSVs (${files.map((f) => path.basename(f)).join(', ')}) could not be read, so the story goes on without them` };
  }
}

/** index.html and data.json, written next to each other. */
async function write(dir, data) {
  const { renderGlowStory } = await import('./glow/story.mjs');
  const { buildPage } = await import('./page.mjs');
  const slides = renderGlowStory(data);
  const html = buildPage(data, slides);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    fs.writeFileSync(path.join(dir, 'data.json'), `${JSON.stringify(data, null, 2)}\n`);
  } catch (err) {
    throw new Said(`The story could not be written to ${dir} (${err.code ?? err.message}). Pick another folder with --out <dir>.`);
  }
  return path.join(dir, 'index.html');
}

/** The two questions after the story: connect the agents, keep a year of Claude Code history. */
async function afterStory(io, ctx, env, data) {
  const { out } = io;
  // without a terminal there is no browser sign-in to finish: never start one
  if (io.interactive && !ctx.signedIn()) {
    if (await ask(io, 'Connect these agents to agentmash so your teammates see them?', true)) {
      try {
        await ctx.login();
      } catch (err) {
        out.write(`\n  The sign-in did not finish (${err?.message ?? err}). npx agentmash login tries again whenever you like.\n\n`);
      }
    }
  }
  const cc = data.agents.find((a) => a.id === 'claude-code');
  if (!cc || !io.interactive) return;
  const covered = dayNumber(data.period.end) - dayNumber(cc.firstDay) + 1;
  const settingsFile = claudeSettings(env);
  const current = readSettings(settingsFile);
  if (covered >= SHORT_HISTORY_DAYS || current === null || (current.cleanupPeriodDays ?? 30) >= KEEP_DAYS) return;
  // --yes takes this question's default, no: another tool's settings change only on a keypress
  if (!(await ask(io, "Keep a full year of Claude Code history for next year's wrapped?", false))) return;
  try {
    writeSettings(settingsFile, { ...current, cleanupPeriodDays: KEEP_DAYS });
    out.write(`  Claude Code now keeps ${KEEP_DAYS} days of history (cleanupPeriodDays in ${tilde(env, settingsFile)}).\n\n`);
  } catch {
    out.write(`  ${tilde(env, settingsFile)} could not be written; set "cleanupPeriodDays": ${KEEP_DAYS} there yourself to keep a year.\n\n`);
  }
}

/** ~/.claude/settings.json as an object; {} when it does not exist; null when it is not JSON we can safely rewrite. */
export function readSettings(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Write it whole through a temp file and a rename, so a crash never leaves half a settings file. */
export function writeSettings(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.wrapped-${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}
