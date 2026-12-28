#!/usr/bin/env node
// One pass over the meeting notes of a person who connected a note-taker:
// read the meetings that ended since the last one, let a model pick out what
// was decided, keep that on this machine until the person says yes, and exit.
// user_prompt_submit.mjs starts it in the background (meetings.mjs startPass).
//
// - One pass a machine at a time (pass.lock), three meetings in a pass, four
//   minutes at most.
// - The model is the person's own `claude`, with every tool off, in an empty
//   folder, with AgentMash's hooks off (observe.startRun). It gets the note on
//   its stdin and nothing else gets it: our server is asked for the person's
//   places before, with plain GETs that say nothing of a meeting.
// - Nothing of a note is ever in what this says about itself. What a failed
//   run printed can hold words of the note, so it is not logged, stored or
//   shown, not even in part: each kind of trouble has a sentence of our own
//   (TROUBLE), which `npx agentmash meetings` shows.
// - Disconnecting ends a pass: it looks several times a second whether the
//   sign-in it began with is still there, and leaves at once when it is not.

import crypto from 'node:crypto';
import fs from 'node:fs';
import * as lib from './lib.mjs';
import * as observe from './observe.mjs';
import { openProvider } from './meetings_providers.mjs';
import { PICK_PROMPT, PICK_SCHEMA, checkPicked, readerCommand, readerModel, renderAsk, wordsOf } from './meetings_pick.mjs';
import {
  beginPass,
  PROVIDERS,
  WAITING_MS,
  dueNow,
  keepRecord,
  meetingsPaths,
  patchState,
  readRecord,
  readState,
  records,
  signInStore,
  spendNoteCall,
  sweepOffers,
} from './meetings.mjs';

const fromEnv = (name, usual) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : usual;
};

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** What a pass may take, and one run of the model in it. */
const PASS_MS = fromEnv('AGENTMASH_MEETINGS_PASS_MS', 4 * 60_000);
const RUN_MS = fromEnv('AGENTMASH_MEETINGS_RUN_MS', 100_000);
/** Before its end a pass asks nothing more: a run that is stopped may take two seconds to be gone, and then it is still written down. */
const LAST_MS = 4000;
/** A lock older than any pass is a dead one's, even where its number is a living process's by now. */
const STALE_LOCK_MS = PASS_MS + 2 * 60_000;
const LOOK_MS = 200;
const MEETINGS_A_PASS = 3;
/** The first pass looks this far back from connecting, and never further from then on. */
const FIRST_LOOK_MS = 2 * DAY_MS;
/** A note is read again when it changes this soon after its meeting. */
const CHANGES_MS = DAY_MS;
/** And where the note-taker does not say when a note changed, it is looked at again this often in that time. */
const RELOOK_MS = 4 * HOUR_MS;
/** A note the model gives no usable answer about is left after so many tries, until it changes. */
const TRIES = 3;
/** Of our own server: one answer, and how much of what a person can open is shown to the model. */
const SERVER_MS = 8000;
const PLACES_MOST = 20;
const TASKS_MOST = 40;
const DECISION_PAGES = 3;
/** After the account's limit, or without a `claude` to run. */
const LONG_WAIT_MS = 30 * 60_000;

/** Everything that can go wrong on our side of the notes, in our own words and no others. `wait` is before the next pass. */
const TROUBLE = {
  signed_out_here: { message: 'This machine is not signed in to agentmash any more. Run npx agentmash login.' },
  server: { message: 'agentmash could not be reached, so no notes were read.' },
  no_decisions: { message: 'This server does not keep decisions yet, so no notes were read.', wait: HOUR_MS },
  no_place: { message: 'You have no space or repository on agentmash that a decision could go to yet, so no notes were read.' },
  no_claude: { message: 'Claude Code could not be started on this machine, so no notes were read.', wait: LONG_WAIT_MS },
  claude_limit: { message: 'Your Claude account has reached its limit for now. agentmash reads your notes later.', wait: LONG_WAIT_MS },
  claude_signed_out: { message: 'Claude Code is not signed in on this machine. Run claude and sign in, and agentmash reads your notes again.' },
  claude_model: { message: 'Your Claude account cannot use the model agentmash reads notes with.', wait: HOUR_MS },
  claude_failed: { message: 'Claude Code ended without an answer. agentmash tries again as you work.' },
  claude_slow: { message: 'Claude Code gave no answer about a note in time. agentmash tries again as you work.' },
  claude_unusable: { message: "Claude Code's answer about a note could not be used. agentmash tries again as you work." },
};
/** Two that are about one note, and not about the machine: the next note is still read. */
const OF_ONE_NOTE = new Set(['claude_slow', 'claude_unusable']);
/** One that can be either, which only the other notes of the pass can tell. */
const OF_EITHER = 'claude_failed';

class Trouble extends Error {
  constructor(code) {
    super(TROUBLE[code].message);
    this.code = code;
    this.wait = TROUBLE[code].wait ?? null;
  }
}

const began = Date.now();
const timeLeft = () => PASS_MS - (Date.now() - began);

// ── our own server ──────────────────────────────────────────────────────────

const OURS = new Set(['context_not_found', 'decision_not_found', 'space_not_found', 'room_not_found', 'recipient_not_member']);
const OPEN_TASK = new Set(['backlog', 'todo', 'in_progress', 'in_review']);
const path = (id) => encodeURIComponent(id);

/** One GET as this machine: its JSON, or null when it is not for this person. Throws Trouble when the server is not there. */
async function ask(login, route) {
  const res = await lib.httpStatus('GET', `${login.url}/api/v1/lobby/${route}`, { user: login.token, timeoutMs: SERVER_MS });
  if (!res || res.status >= 500 || res.status === 429) throw new Trouble('server');
  if (res.status === 401) throw new Trouble('signed_out_here');
  if (res.status === 404 && route.startsWith('decisions') && !OURS.has(res.json?.code)) throw new Trouble('no_decisions');
  return res.status === 200 && res.json && typeof res.json === 'object' ? res.json : null;
}

const people = (members) =>
  (Array.isArray(members) ? members : []).flatMap((m) =>
    typeof m?.login === 'string' ? [{ login: m.login.toLowerCase(), ...(m.display_name && m.display_name !== m.login ? { name: String(m.display_name) } : {}) }] : []
  );

/**
 * The decisions of a place, active and cancelled, the newest first, and the
 * people a decision there can go to. Null when it is not the person's any more.
 * The people are never asked for by themselves: GET /lobby/members writes a
 * line into a room's audit that every member can read, and so would tell them
 * that somebody's meeting is being read.
 */
async function decisionsOf(login, at) {
  const found = [];
  let members = [];
  const [key, value] = Object.entries(at)[0];
  let before = '';
  for (let page = 0; page < DECISION_PAGES; page++) {
    const answer = await ask(login, `decisions?${key}=${path(value)}&status=all&limit=100${before}`);
    if (!answer) return null;
    found.push(...(Array.isArray(answer.items) ? answer.items : []));
    if (page === 0) members = people(answer.members);
    if (typeof answer.next !== 'string' || !answer.next) break;
    before = `&before=${path(answer.next)}`;
  }
  return { decisions: found.filter((d) => typeof d?.id === 'string'), people: members };
}

/**
 * Where this person's decisions can go: each of their spaces, and each
 * repository in none, with its people, open tasks and decisions. `at` is the
 * place as the contract writes it, `key` what the model calls it.
 */
async function readPlaces() {
  const login = lib.readUserLogin();
  if (!login) throw new Trouble('signed_out_here');
  const spaces = await ask(login, 'spaces');
  const repos = await ask(login, 'spaces/repos');
  const wanted = [
    ...(spaces?.spaces ?? []).map((space) => ({
      at: { space: space.id },
      name: space.name,
      repositories: (space.rooms ?? []).filter((r) => r.you_open && r.repo).map((r) => ({ repo: r.repo, room: r.room_ref })),
      tasks: async () => (await ask(login, `spaces/${path(space.id)}/tasks`))?.tasks ?? [],
    })),
    // a repository in a space of somebody else's takes no decisions of its own
    ...(repos?.repos ?? [])
      .filter((r) => r.you_open && r.room_ref && !r.in_space)
      .map((r) => ({
        at: { room: r.room_ref },
        name: r.repo,
        repositories: [{ repo: r.repo, room: r.room_ref }],
        tasks: async () => [],
      })),
  ].slice(0, PLACES_MOST);

  const places = [];
  for (const place of wanted) {
    const known = await decisionsOf(login, place.at);
    if (!known) continue;
    const tasks = (await place.tasks()).filter((t) => OPEN_TASK.has(t?.status)).slice(0, TASKS_MOST);
    places.push({ ...place, key: `P${places.length + 1}`, ...known, tasks: tasks.map(({ id, title }) => ({ id, title })) });
  }
  if (places.length === 0) throw new Trouble('no_place');
  return { you: String(spaces?.you ?? login.login).toLowerCase(), places };
}

// ── the model ───────────────────────────────────────────────────────────────

let run = null; // the model's run, while there is one

/**
 * What the model answers about one note. Throws Trouble. The words readRun
 * gives with a failure can be the note's own, so only the kind of it is used.
 */
async function askModel(text) {
  run = observe.startRun(readerCommand({ system: PICK_PROMPT, schema: PICK_SCHEMA }), text, { limitMs: Math.min(RUN_MS, Math.max(1000, timeLeft() - LAST_MS)) });
  const over = await run.done;
  run = null;
  const read = observe.readRun(over, { asked: readerModel(), who: 'the reader' });
  if (read.unstarted) throw new Trouble('no_claude');
  if (read.hold) throw new Trouble('claude_limit');
  if (read.failed) throw new Trouble(read.access ? 'claude_signed_out' : read.model ? 'claude_model' : 'claude_failed');
  if (read.bad) throw new Trouble(over.timedOut ? 'claude_slow' : 'claude_unusable');
  return read.out.structured_output;
}

// ── one note-taker ──────────────────────────────────────────────────────────

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
const time = (iso) => Date.parse(iso ?? '') || 0;
const endOf = (meeting) => time(meeting.ended_at ?? meeting.started_at);

/** Whether a meeting is to be read: one that never was, or one whose note has changed since, or may have, on the day after it. */
function toRead(provider, meeting, now) {
  const record = readRecord(provider, meeting.id);
  if (!record) return true;
  if (meeting.changed_at) return meeting.changed_at !== record.changed_at ? time(meeting.changed_at) - endOf(meeting) <= CHANGES_MS : record.tries > 0 && record.tries < TRIES;
  if (record.tries > 0) return record.tries < TRIES;
  return now - endOf(meeting) <= CHANGES_MS && now - time(record.read_at) >= RELOOK_MS;
}

/** The next free name for an item: i1, i2, … over every note-taker, since the person may type it. */
function namer() {
  const used = records().flatMap((record) => record.items.map((item) => Number(/^i(\d+)$/.exec(item.item)?.[1]) || 0));
  let last = Math.max(0, ...used, ...PROVIDERS.map((provider) => readState(provider)?.last_item ?? 0));
  return (provider) => {
    last += 1;
    patchState(provider, { last_item: last });
    return `i${last}`;
  };
}

const oneLine = (value, max) => [...lib.redactSecrets(String(value ?? '').replace(/[\p{Cf}\u{E0000}-\u{E007F}\uFE00-\uFE0F]/gu, '').replace(/[\p{Cc}\p{Cs}\s]+/gu, ' ').trim())].slice(0, max).join('');

/** The meeting as an item names it (contract.md): no people, and nothing of what was said. */
const meetingOf = (provider, note) => ({
  provider,
  title: oneLine(note.title, 200) || 'Untitled meeting',
  url: note.link && note.link.length <= 500 && /^https:\/\/[^\s"<>]+$/.test(note.link) ? note.link : null,
  at: note.started_at ?? note.ended_at,
});

/**
 * Reads one note with the model and keeps what was found. Throws Trouble that
 * is the machine's. Resolves with { read } for a note the model answered
 * about, with { trouble } for a note's own, and with { trouble, tried } where
 * it can be either: `tried()` counts it as a try at this note, and `first` is
 * whether none was counted before.
 */
async function readNote(provider, note, listed, { you, places }, newId) {
  const before = readRecord(provider, note.id);
  const words = hash(wordsOf(note));
  const now = Date.now();
  const kept = { id: note.id, at: new Date(endOf(note)).toISOString(), changed_at: listed.changed_at ?? null, words, read_at: new Date(now).toISOString() };
  // saved again with the same words in it, or looked at again for nothing: what was found stands
  if (before && before.words === words && before.tries === 0) {
    keepRecord(provider, { ...before, ...kept });
    return { read: false };
  }

  const mine = records(now).find((record) => record.provider === provider && record.id === note.id);
  const earlier = (mine?.items ?? []).map(({ answered, ...item }) => item);
  const answered = (mine?.items ?? []).filter((item) => item.answered);
  const same = { meeting: meetingOf(provider, note), rooms: Object.fromEntries(places.flatMap((p) => (p.at.space ? p.repositories.map((r) => [r.room, p.at.space]) : []))) };
  let trouble = null;
  let picked = { items: [], left_out: 0 };
  const some = wordsOf(note).trim() !== '';
  if (some) {
    try {
      picked = checkPicked(await askModel(renderAsk({ you, note, places, answered, now })), { note, places, earlier, answered: answered.map((item) => item.item), newId: () => newId(provider), now });
      if (picked.unread) throw new Trouble('claude_unusable');
    } catch (err) {
      if (!OF_ONE_NOTE.has(err?.code) && err?.code !== OF_EITHER) throw err;
      trouble = err;
    }
  }
  if (trouble) {
    const tries = (before?.words === words ? before.tries : 0) + 1;
    const tried = () => keepRecord(provider, { ...same, items: earlier, left_out: before?.left_out ?? 0, ...kept, tries });
    if (trouble.code === OF_EITHER) return { trouble, tried, first: tries === 1 };
    tried();
    return { trouble };
  }
  // what the person has answered stays known, also where it was not found this time
  const again = new Set(picked.items.map((item) => item.item));
  const items = [...picked.items, ...answered.filter((item) => !again.has(item.item)).map(({ answered: yes, ...item }) => item)];
  keepRecord(provider, { ...same, items, left_out: picked.left_out, ...kept, tries: 0 });
  return { read: some };
}

/** One note-taker's part of the pass. `room` is how many meetings may still be read. Returns how many were. */
async function passOf(provider, shared, room) {
  const now = Date.now();
  let spent = false;
  const spend = () => {
    const free = spendNoteCall(provider);
    if (!free) spent = true;
    return free;
  };
  const client = openProvider(provider, { store: signInStore(provider), spend });
  try {
    const since = Math.max(now - WAITING_MS, time(readState(provider)?.connected_at) - FIRST_LOOK_MS);
    const listed = (await client.endedSince(since, now)).filter((meeting) => toRead(provider, meeting, now)).slice(0, room);
    let trouble = null;
    if (listed.length > 0) {
      // where nothing can be kept, nothing is read
      shared.places ??= await readPlaces();
      const notes = await client.notes(listed.map((meeting) => meeting.id));
      const either = [];
      let read = false;
      for (const note of notes) {
        if (timeLeft() < LAST_MS + 1000) break;
        const done = await readNote(provider, note, listed.find((m) => m.id === note.id), shared.places, shared.newId);
        trouble = done.trouble ?? trouble;
        read ||= done.read === true;
        if (done.tried) either.push(done);
      }
      // Claude that has answered about another note in this pass is well, so the trouble was this note's. That was
      // so already for one with a try behind it, and with only such notes left it would be asked about for a week.
      if (!read && either.some((one) => one.first)) throw either[0].trouble;
      for (const { tried } of either) tried();
      // one that is listed and cannot be read is not asked for in every pass
      for (const meeting of spent ? [] : listed.filter((m) => !notes.some((note) => note.id === m.id))) {
        const before = readRecord(provider, meeting.id);
        const nothing = { items: [], left_out: 0, words: null, meeting: meetingOf(provider, meeting), at: new Date(endOf(meeting)).toISOString() };
        keepRecord(provider, { ...nothing, ...before, id: meeting.id, changed_at: meeting.changed_at, read_at: new Date(now).toISOString(), tries: (before?.tries ?? 0) + 1 });
      }
    }
    patchState(provider, { last_pass_at: new Date().toISOString(), wait_until: null, trouble: trouble && { code: trouble.code, message: trouble.message } });
    return listed.length;
  } catch (err) {
    // the two kinds that have a sentence of our own; a fault of this file's says only that there was one
    const ours = err instanceof Trouble || err?.name === 'MeetingsError';
    const wait = err?.wait ?? err?.retryAfterMs ?? null;
    patchState(provider, {
      trouble: ours ? { code: err.code, message: err.message } : { code: 'fault', message: 'agentmash could not finish reading your notes. It tries again as you work.' },
      wait_until: wait ? new Date(Date.now() + wait).toISOString() : null,
    });
    return 0;
  } finally {
    await client.close();
  }
}

// ── the pass ────────────────────────────────────────────────────────────────

const { dir, pass: lock } = meetingsPaths();
let held = false;

/** Takes the lock, and one that is older than any pass first out of the way: its number is a living process's that is no pass. */
function takeLock() {
  try {
    const { mtimeMs } = fs.statSync(lock);
    if (Date.now() - mtimeMs > STALE_LOCK_MS && observe.lockHolder(lock) !== null) {
      const aside = `${lock}.${process.pid}`;
      fs.renameSync(lock, aside); // one of those who try gets to do it
      fs.rmSync(aside, { recursive: true, force: true });
    }
  } catch {
    // there is none, or somebody else has just taken it away
  }
  return observe.takeLock(lock);
}

process.on('exit', () => {
  run?.stop();
  if (!held) return;
  observe.releaseLock(lock);
  try {
    fs.rmdirSync(dir); // only when it is empty: a note-taker was disconnected as this began
  } catch {}
});
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => process.exit(0));

async function main() {
  if (lib.envSwitch?.(process.env.AGENTMASH_DISABLE)) return;
  // an update writes these files one by one: beside an observe.mjs without the lock and the runner there is no pass
  if (!['takeLock', 'holdsLock', 'releaseLock', 'lockHolder', 'startRun', 'readRun'].every((name) => typeof observe[name] === 'function')) return;
  const due = dueNow().map((c) => c.provider);
  if (due.length === 0 || !takeLock()) return;
  held = true;
  // another pass may have ended between the look and the lock
  const mine = dueNow().filter((c) => due.includes(c.provider));
  if (mine.length === 0) return;

  const still = () => observe.holdsLock(lock) && mine.every((c) => readState(c.provider)?.connected_at === c.connected_at);
  setInterval(() => still() || process.exit(0), LOOK_MS).unref();
  setTimeout(() => process.exit(0), PASS_MS).unref();

  sweepOffers();
  const shared = { places: null, newId: namer() };
  let room = MEETINGS_A_PASS;
  for (const { provider } of mine) {
    if (room <= 0 || timeLeft() < LAST_MS + 1000) break; // the other one is still due, and the next prompt starts its pass
    beginPass(provider);
    room -= await passOf(provider, shared, room);
  }
}

main().then(
  () => process.exit(0),
  () => process.exit(1)
);
