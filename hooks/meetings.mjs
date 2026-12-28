// What reading meetings keeps on this machine, and the only file that touches
// it: ~/.agentmash/meetings/, a folder for each note-taker that is connected.
//
//   granola/signin.json      the sign-in: tokens, and where they are renewed and ended
//   granola/state.json       when it was connected and last read, and what went wrong
//   granola/refresh.lock/    held while a sign-in is renewed
//   granola/elsewhere        an empty file, from when a pass was due in a session with another Claude account
//   granola/read/            a file for each meeting that was read: what was found in it, and never the note
//   granola/answered/        a file for each item the person has said yes or no to, with the id a decision has on the server
//   offered/                 an empty file for each session that was told what waits
//   pass.lock/               held by the one pass there is at a time (meetings_worker.mjs)
//
// What was found is written by the pass alone, and an answer or an offer is a
// file of its own, made once. So a pass, a hook and a tool can all be at it at
// the same time, and none of them undoes what another did.
//
// Everything is the person's alone (0600 in folders of 0700) and written
// whole, then renamed, so nobody reads half of it. A folder is made by
// connecting and by nothing else: whatever still runs when a note-taker is
// disconnected finds no folder to write to, and leaves nothing behind.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as lib from './lib.mjs';
import { MeetingsError, NOTE_TAKERS, REQUEST_MS, revokeSignIn } from './meetings_client.mjs';

/** Reads of notes in an hour, two under the ten Granola's free plan allows. */
export const NOTE_CALLS_AN_HOUR = 8;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** How long an item waits for an answer, and how far back a pass looks for meetings. */
export const WAITING_MS = 7 * DAY_MS;
/** From one pass to the next. */
export const PASS_EVERY_MS = 10 * 60_000;
const POSIX = process.platform !== 'win32';

/** The note-takers there are, by the names the command takes. */
export const PROVIDERS = Object.keys(NOTE_TAKERS);

/** Every path of this feature, under ~/.agentmash or AGENTMASH_HOME. */
export function meetingsPaths(provider = null) {
  const dir = path.join(process.env.AGENTMASH_HOME || os.homedir(), '.agentmash', 'meetings');
  if (provider === null) return { dir, offered: path.join(dir, 'offered'), pass: path.join(dir, 'pass.lock') };
  if (!PROVIDERS.includes(provider)) throw new Error('no such note-taker');
  const own = path.join(dir, provider);
  return {
    dir,
    own,
    signin: path.join(own, 'signin.json'),
    state: path.join(own, 'state.json'),
    lock: path.join(own, 'refresh.lock'),
    elsewhere: path.join(own, 'elsewhere'),
    read: path.join(own, 'read'),
    answered: path.join(own, 'answered'),
  };
}

// ── files ───────────────────────────────────────────────────────────────────

function readJson(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Makes a folder of the person's alone, and of one that was there already. */
function ownFolder(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (POSIX) fs.chmodSync(dir, 0o700);
}

/**
 * Writes a file whole through a temporary one beside it. The folder has to be
 * there: false when it is gone, which is a note-taker disconnected meanwhile.
 * With `lasting` it is on the disk when this returns, which takes longer.
 */
function writeWhole(file, value, { lasting = false } = {}) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`);
      if (lasting) fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    if (err?.code === 'ENOENT') return false;
    throw err;
  }
}

/** Takes a folder away in one step, so nobody finds half of it, and then deletes it. */
function removeWhole(dir) {
  const aside = path.join(path.dirname(dir), `.gone-${crypto.randomBytes(6).toString('hex')}`);
  try {
    fs.renameSync(dir, aside);
  } catch (err) {
    if (err?.code === 'ENOENT') return;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    return;
  }
  fs.rmSync(aside, { recursive: true, force: true, maxRetries: 5 });
}

/** Deletes what removeWhole had moved aside when it was stopped. */
function sweep(dir) {
  try {
    for (const name of fs.readdirSync(dir)) if (name.startsWith('.gone-')) fs.rmSync(path.join(dir, name), { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // no folder, so nothing in it
  }
}

// ── the lock for renewing a sign-in ─────────────────────────────────────────
//
// A refresh token works once. When it comes twice, a provider takes the second
// for a thief's and ends the whole sign-in, so two processes must never renew
// at the same time. Unlike the worker's lock, whoever finds this one taken
// waits, and reads the sign-in again afterwards: it has most likely been
// renewed by then.

const LOOK_MS = 40;
const ours = new Set(); // the locks this process holds, by their word

const wordIn = (lock) => {
  try {
    return fs.readFileSync(path.join(lock, 'holder'), 'utf8');
  } catch {
    return '';
  }
};

/** Whether the process that wrote `word` is gone. Our own number in a word we did not write was somebody's before us. */
function isDead(word) {
  const pid = Number(/^(\d+) /.exec(word)?.[1]);
  if (!pid) return false; // no word yet: its holder is between two steps
  if (pid === process.pid) return !ours.has(word);
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

/** Removes the lock that holds `word`, unless somebody else took it since. */
function breakLock(lock, word) {
  const aside = `${lock}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.renameSync(lock, aside); // only one of those who try gets to do it
  } catch {
    return;
  }
  if (wordIn(aside) !== word) {
    try {
      fs.renameSync(aside, lock); // a new holder's: back it goes
      return;
    } catch {
      // yet another one is there by now
    }
  }
  fs.rmSync(aside, { recursive: true, force: true });
}

/**
 * Runs `work` while no other process does the same for this lock. A holder
 * that is dead, or that has held it for `patienceMs` while we looked on, is
 * not renewing anything any more: a request takes REQUEST_MS at most. The time
 * is counted in looks and not by the clock, since a laptop that sleeps stops
 * the holder and us alike. Throws `gone` when the folder is not there.
 */
async function whileAlone(lock, work, { patienceMs = REQUEST_MS + 5000, gone, tooLong }) {
  const word = `${process.pid} ${crypto.randomBytes(8).toString('hex')}`;
  let watched = null;
  let looks = 0;
  let turns = 0;
  for (;;) {
    try {
      fs.mkdirSync(lock, { mode: 0o700 });
      break;
    } catch (err) {
      if (err?.code === 'ENOENT') throw gone();
      if (err?.code !== 'EEXIST') throw err;
    }
    const holder = wordIn(lock);
    if (holder !== watched) {
      watched = holder;
      looks = 0;
      if (++turns > 50) throw tooLong(); // one holder after another, for as long as we have waited
    }
    if (isDead(holder) || looks * LOOK_MS >= patienceMs) {
      breakLock(lock, holder);
      watched = null;
      continue;
    }
    looks += 1;
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
  ours.add(word);
  try {
    fs.writeFileSync(path.join(lock, 'holder'), word, { mode: 0o600 });
    return await work();
  } catch (err) {
    throw err?.code === 'ENOENT' ? gone() : err; // the folder went while we worked
  } finally {
    if (wordIn(lock) === word) fs.rmSync(lock, { recursive: true, force: true });
    ours.delete(word);
  }
}

// ── the sign-in ─────────────────────────────────────────────────────────────

const signedOut = (provider) => () =>
  new MeetingsError('signed_out', `The sign-in to ${NOTE_TAKERS[provider].label} has ended. Connect it again with npx agentmash meetings connect ${provider}.`);
const stuck = (provider) => () => new MeetingsError('slow', `Another agentmash process is still renewing the sign-in to ${NOTE_TAKERS[provider].label}.`);

/**
 * The sign-in to one note-taker as it is on the disk, for openClient. `end`
 * is given the access token that is over, and leaves one that somebody has
 * renewed since. It keeps the file without its tokens, so that `npx agentmash
 * meetings` can say the sign-in is over and no pass is started for it.
 */
export function signInStore(provider, { patienceMs } = {}) {
  const paths = meetingsPaths(provider);
  return {
    read: () => readJson(paths.signin),
    write(next) {
      // a renewed sign-in that is lost to a crash cannot be renewed again
      if (!writeWhole(paths.signin, next, { lasting: true })) throw signedOut(provider)();
      return next;
    },
    end(token) {
      const { access_token, refresh_token, ...rest } = readJson(paths.signin) ?? {};
      if (access_token && access_token === token) writeWhole(paths.signin, { ...rest, ended_at: new Date().toISOString() });
    },
    alone: (work) => whileAlone(paths.lock, work, { patienceMs, gone: signedOut(provider), tooLong: stuck(provider) }),
  };
}

// ── whose Claude reads the notes ────────────────────────────────────────────
//
// A pass runs in the environment of the session a prompt was typed in, and a
// project may set another account or a gateway there. The notes of every
// meeting are not for that one. So connecting keeps a hash of what the
// environment chose, and a pass runs only where it is the same. The variables
// are never taken out instead: some people have their account only there.

/** The variables that say which account Claude Code uses and where it sends what it reads: every ANTHROPIC_ one, but for those that choose a model or a log. */
const CHOOSES = /^(?:ANTHROPIC_(?!(?:\w*MODEL\w*|BETAS|LOG)$)\w+|CLAUDE_CODE_USE_(?:BEDROCK|MANTLE|VERTEX|FOUNDRY|ANTHROPIC_\w+)|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CONFIG_DIR)$/;
/** And those of a cloud, which choose nothing until Claude is asked through one. */
const OF_CLOUD = /^(?:AWS_(?:PROFILE|ACCESS_KEY_ID|BEARER_TOKEN_BEDROCK)|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GCLOUD_PROJECT)$/;
const THROUGH_CLOUD = /^CLAUDE_CODE_USE_/;
/** The address Claude Code uses anyway. The desktop app names it in every session. */
const USUAL_ADDRESS = 'https://api.anthropic.com';

/**
 * What of `env` chooses the account and the address of Claude Code: `names`,
 * the variables that do, and `key`, a hash of them with their values, or ''
 * where there are none and Claude Code uses its own sign-in.
 */
export function claudeOf(env = process.env) {
  const values = (wanted) =>
    Object.keys(env)
      .filter((name) => wanted.test(name))
      .flatMap((name) => {
        const value = String(env[name] ?? '').trim();
        if (THROUGH_CLOUD.test(name)) return value === '' || /^(?:0|false|no|off)$/i.test(value) ? [] : [[name, '1']];
        const said = name === 'ANTHROPIC_BASE_URL' ? value.replace(/\/+$/, '') : value;
        return said === '' || (name === 'ANTHROPIC_BASE_URL' && said === USUAL_ADDRESS) ? [] : [[name, said]];
      });
  const set = values(CHOOSES);
  if (set.some(([name]) => THROUGH_CLOUD.test(name))) set.push(...values(OF_CLOUD));
  set.sort(([a], [b]) => (a < b ? -1 : 1));
  return { names: set.map(([name]) => name), key: set.length === 0 ? '' : crypto.createHash('sha256').update(JSON.stringify(set)).digest('hex') };
}

/**
 * The keys a pass may have where `env` is the person's own. There are two
 * with CLAUDE_CODE_OAUTH_TOKEN in it, since Claude Code does not hand that one
 * on to its hooks, and a pass then runs with the sign-in of the machine.
 */
export const claudeKeys = (env = process.env) => [...new Set([claudeOf(env).key, claudeOf({ ...env, CLAUDE_CODE_OAUTH_TOKEN: '' }).key])];

/**
 * Keeps a new sign-in, and starts its state afresh. The only thing that makes
 * a note-taker's folder. `claude` are the claudeKeys its notes may be read with.
 */
export async function saveSignIn(provider, signin, { account = null, claude = claudeKeys() } = {}) {
  const paths = meetingsPaths(provider);
  ownFolder(paths.dir);
  ownFolder(paths.own);
  const store = signInStore(provider);
  await store.alone(() => {
    writeWhole(paths.state, { connected_at: new Date().toISOString(), account, claude });
    fs.rmSync(paths.elsewhere, { force: true });
    store.write(signin); // last, since this file is what says that it is connected
  });
}

// ── the state ───────────────────────────────────────────────────────────────

/** What is known of one note-taker: { connected_at, account, last_pass_at, trouble, wait_until, note_calls }, or null. */
export const readState = (provider) => (fs.existsSync(meetingsPaths(provider).signin) ? (readJson(meetingsPaths(provider).state) ?? {}) : null);

/** Changes some of it. False when the note-taker is not connected, and then nothing is written. */
export function patchState(provider, patch) {
  const now = readState(provider);
  return now !== null && writeWhole(meetingsPaths(provider).state, { ...now, ...patch });
}

/** Every note-taker with a folder here, with all that is known of it. */
const everyOne = () =>
  PROVIDERS.flatMap((provider) => {
    const state = readState(provider);
    return state === null ? [] : [{ provider, label: NOTE_TAKERS[provider].label, signed_in: Boolean(readJson(meetingsPaths(provider).signin)?.access_token), ...state }];
  });

/**
 * Every note-taker with a folder here: { provider, label, signed_in, account,
 * connected_at, last_pass_at, trouble, wait_until, elsewhere_since }. The last
 * is since when a pass has been due and only sessions with another Claude
 * account or address were there to start it, or null.
 */
export function connections() {
  return everyOne().map(({ note_calls, claude, ...rest }) => {
    const since = fs.statSync(meetingsPaths(rest.provider).elsewhere, { throwIfNoEntry: false })?.mtime.toISOString() ?? null;
    return { ...rest, elsewhere_since: since };
  });
}

/**
 * Counts one call that reads notes, before it is made. False when this hour's
 * are spent, or when the note-taker is not connected.
 */
export function spendNoteCall(provider, now = Date.now()) {
  const calls = (Array.isArray(readState(provider)?.note_calls) ? readState(provider).note_calls : []).filter((at) => at > now - HOUR_MS && at <= now);
  return calls.length < NOTE_CALLS_AN_HOUR && patchState(provider, { note_calls: [...calls, now] });
}

// ── what was read, and what waits ───────────────────────────────────────────

const named = (text) => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 32);
const namesIn = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

/** Makes the empty file `name` in `dir`: true for whoever makes it, false when it is there, or when the folder above has gone. */
function markOnce(dir, name) {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 }); // never the one above it: that is connecting's to make
  } catch (err) {
    if (err?.code !== 'EEXIST') return false;
  }
  try {
    fs.closeSync(fs.openSync(path.join(dir, name), 'wx', 0o600));
    return true;
  } catch {
    return false;
  }
}

/** What is known of a meeting that was read (keepRecord), or null. */
export const readRecord = (provider, id) => readJson(path.join(meetingsPaths(provider).read, `${named(id)}.json`));

/**
 * Keeps what a pass found in a meeting: { id, at, changed_at, words, read_at,
 * tries, meeting, items, left_out, rooms }. `words` is a hash of the note.
 * False when the note-taker is not connected any more.
 */
export function keepRecord(provider, record) {
  const { own, read } = meetingsPaths(provider);
  try {
    fs.mkdirSync(read, { mode: 0o700 });
  } catch (err) {
    if (err?.code !== 'EEXIST') return false;
  }
  return fs.existsSync(own) && writeWhole(path.join(read, `${named(record.id)}.json`), record);
}

/**
 * Every meeting that was read here, the newest first, with its items as they
 * stand: `answered` on those the person has answered. An item goes after
 * WAITING_MS, and a meeting's file once no pass looks that far back either.
 */
export function records(now = Date.now()) {
  const all = [];
  for (const provider of PROVIDERS) {
    const paths = meetingsPaths(provider);
    const answered = new Set(namesIn(paths.answered));
    for (const name of namesIn(paths.read)) {
      const record = name.endsWith('.json') ? readJson(path.join(paths.read, name)) : null;
      if (!record || !Array.isArray(record.items)) continue;
      const items = record.items.filter((item) => now - Date.parse(item.found_at) < WAITING_MS);
      if (items.length === 0 && now - Date.parse(record.at) > WAITING_MS + DAY_MS) {
        fs.rmSync(path.join(paths.read, name), { force: true });
        for (const item of record.items) fs.rmSync(path.join(paths.answered, item.item), { force: true });
        continue;
      }
      all.push({ ...record, provider, items: items.map((item) => ({ ...item, answered: answered.has(item.item) })) });
    }
  }
  return all.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Whether an item belongs to `place`. One with no place of its own belongs everywhere, and a room of a space stands for that space. */
const belongs = (item, record, place) =>
  !item.place ||
  (place?.space !== undefined && item.place.space === place.space) ||
  (place?.room !== undefined && (item.place.room === place.room || (item.place.space !== undefined && record.rooms?.[place.room] === item.place.space)));

/** The meetings with something that waits, and only what waits in them. */
const unanswered = (belonging, now) =>
  records(now).flatMap((record) => {
    const items = record.items.filter((item) => !item.answered && belonging(item, record));
    return items.length ? [{ ...record, items }] : [];
  });

/** What the server calls a decision (server/src/decisions-contract.ts, DECISION_ID_PATTERN), and nothing else that could stand there. */
const DECISION_ID = /^D-(?:[1-9][0-9]{0,8}|(?=[0-9]*[A-Z])[0-9A-Z]{5})$/;

/**
 * The id the decision of `step` was saved under, as `decision`, or null. Every space has a D-14 of its own, so where the
 * step's own place does not say that it is the same one, `decision_place` beside it is where the decision was saved: the
 * note named no project, or only a repository, which can be in a space by now.
 */
function savedAs(record, step) {
  const { id, place } = (typeof step.decision === 'string' && readJson(path.join(meetingsPaths(record.provider).answered, step.decision))) || {};
  const own = step.place;
  if (!id || !place || (own?.space && own.space !== place.space) || (own?.room && place.room && own.room !== place.room)) return { decision: null };
  return own && own.space === place.space && own.room === place.room ? { decision: id } : { decision: id, decision_place: place };
}

/**
 * What waits for the person's yes: { items, left_out }, as contract.md has it
 * ("What waits on the machine"). With no `place`, everything.
 */
export function waiting({ place = null, now = Date.now() } = {}) {
  const found = unanswered((item, record) => !place || belongs(item, record, place), now);
  const here = new Set(found.flatMap((record) => record.items.map((item) => item.item)));
  return {
    items: found.flatMap((record) =>
      record.items.map(({ answered, ...item }) => ({
        ...item,
        meeting: record.meeting,
        // its decision may have been answered before it
        ...(item.kind === 'next_step' ? (here.has(item.decision) ? { decision: item.decision } : savedAs(record, item)) : {}),
      }))
    ),
    left_out: found.reduce((sum, record) => sum + (record.left_out ?? 0), 0),
  };
}

/**
 * The person has answered: `save` are the items the server has taken, never
 * before it said so, and `drop` the ones they do not want. None of them is
 * asked again. `saved` has every decision among them that is on the server
 * now, by its item: { id, place }, the place being where it was saved and not
 * what the note named, for the next steps that are answered later. Returns how
 * many waited until now.
 */
export function answer({ save = [], drop = [], saved = {}, now = Date.now() } = {}) {
  const ids = new Set([...save, ...drop]);
  let done = 0;
  for (const record of records(now)) {
    const { answered: dir } = meetingsPaths(record.provider);
    for (const { item, kind, answered } of record.items) {
      if (!ids.has(item)) continue;
      if (!answered && markOnce(dir, item)) done += 1;
      const { id, place } = (saved && Object.hasOwn(saved, item) && saved[item]) || {};
      const at = ['space', 'room'].find((key) => typeof place?.[key] === 'string');
      if (kind !== 'decision' || typeof id !== 'string' || !DECISION_ID.test(id) || !at) continue;
      try {
        writeWhole(path.join(dir, item), { id, place: { [at]: place[at] } });
      } catch {
        // it is answered all the same, and its next steps go without it
      }
    }
  }
  return done;
}

/** A meeting's name as it can stand between double quotation marks in what an agent reads: somebody else wrote it, and it must not end them. */
const quotable = (title) => lib.quotedText(title, 80) || 'Untitled meeting';

/**
 * What a session of `place` is told of what waits, once in its life: how many
 * decisions and next steps came from the newest meeting that has any for it,
 * { decisions, next_steps, meeting, at }. `meeting` is ready to be said between
 * double quotation marks (contract.md, "Asking the person"). Null when nothing waits, and every
 * time after the first. Never throws: a hook asks this.
 */
export function offerOnce(sessionId, place = null, now = Date.now()) {
  try {
    const { dir, offered } = meetingsPaths();
    if (!sessionId || !fs.existsSync(dir)) return null;
    const [newest] = unanswered((item, record) => belongs(item, record, place), now);
    if (!newest || !markOnce(offered, named(sessionId))) return null;
    const many = (kind) => newest.items.filter((item) => item.kind === kind).length;
    return { decisions: many('decision'), next_steps: many('next_step'), meeting: quotable(newest.meeting.title), at: newest.meeting.at };
  } catch {
    return null;
  }
}

/** Forgets the sessions that were told more than a week ago. */
export function sweepOffers(now = Date.now()) {
  const { offered } = meetingsPaths();
  for (const name of namesIn(offered)) {
    try {
      if (now - fs.statSync(path.join(offered, name)).mtimeMs > WAITING_MS) fs.rmSync(path.join(offered, name), { force: true });
    } catch {
      // another pass was here first
    }
  }
}

// ── starting a pass ─────────────────────────────────────────────────────────

/** The note-takers whose time has come. A time that lies ahead is a clock that was set back, and holds nothing up. */
function dueAnywhere(now) {
  const since = (iso) => now - (Date.parse(iso ?? '') || 0);
  return everyOne().filter((c) => {
    if (!c.signed_in) return false;
    const looked = since(c.tried_at);
    const waits = -since(c.wait_until);
    return !(looked >= 0 && looked < PASS_EVERY_MS) && !(waits > 0 && waits <= DAY_MS);
  });
}

/** Of those, the ones that were connected with the Claude account and address of this environment. */
function readHere(due) {
  if (due.length === 0) return due;
  const { key } = claudeOf();
  return due.filter((c) => (c.claude ?? ['']).includes(key));
}

/** The note-takers a pass has to look at now, and may with the Claude account it would run with here. */
export const dueNow = (now = Date.now()) => readHere(dueAnywhere(now));

/** Remembers since when passes have been due only where they may not run. */
function noteElsewhere(provider) {
  try {
    fs.closeSync(fs.openSync(meetingsPaths(provider).elsewhere, 'wx', 0o600));
  } catch {
    // it is remembered already, or the note-taker was just disconnected
  }
}

/** Written before a pass looks at a note-taker, so that one that dies is not started again with every prompt. */
export function beginPass(provider) {
  patchState(provider, { tried_at: new Date().toISOString() });
  fs.rmSync(meetingsPaths(provider).elsewhere, { force: true });
}

/**
 * Starts a pass in the background when one is due, and says whether it did.
 * For user_prompt_submit.mjs: it takes a few small reads, waits for nothing
 * and never throws. A pass runs the person's own `claude` with
 * AGENTMASH_DISABLE set, and must not start another through that one's hooks.
 */
export function startPass({ now = Date.now(), script = fileURLToPath(new URL('./meetings_worker.mjs', import.meta.url)) } = {}) {
  try {
    const { dir } = meetingsPaths();
    if (lib.envSwitch?.(process.env.AGENTMASH_DISABLE) ?? process.env.AGENTMASH_DISABLE) return false;
    if (!fs.existsSync(dir)) return false;
    const due = dueAnywhere(now);
    const here = readHere(due);
    for (const c of due) if (!here.includes(c)) noteElsewhere(c.provider);
    if (here.length === 0 || !fs.existsSync(script)) return false;
    const child = spawn(process.execPath, [script], { cwd: path.dirname(dir), detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {}); // a spawn that fails says so later, and without a listener that is a crash
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** Waits until the pass that is under way has seen that it is over (it looks several times a second), for `limitMs` at most. */
async function passEnded(limitMs) {
  const { pass } = meetingsPaths();
  const holder = () => {
    try {
      const pid = Number(fs.readFileSync(path.join(pass, 'pid'), 'utf8'));
      if (!(pid > 0) || pid === process.pid) return false;
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let waited = 0; waited < limitMs && holder(); waited += LOOK_MS) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
}

// ── leaving ─────────────────────────────────────────────────────────────────

/**
 * Disconnects a note-taker: deletes everything of it here, then ends the
 * sign-in at the provider. In that order, so that whatever the provider
 * answers, and even if this is stopped half way, nothing stays on the disk.
 * With the last one the whole folder goes. A pass that is under way ends by
 * itself, its model with it, and is waited for. Resolves with { provider, label,
 * ended }, `ended` being whether the sign-in is known to be over there, or
 * null when it was not connected.
 */
export async function disconnect(provider, { limitMs, patienceMs } = {}) {
  const paths = meetingsPaths(provider);
  let saved = null;
  const known = fs.existsSync(paths.own);
  const remove = () => {
    saved = readJson(paths.signin); // read last, so that it is the token that was not spent yet
    removeWhole(paths.own);
  };
  if (known) {
    // a renewal that is under way ends first, or its new tokens would be known to nobody and stay good
    await signInStore(provider, { patienceMs })
      .alone(remove)
      .catch(() => remove());
  }
  sweep(paths.dir);
  if (known) await passEnded(3000);
  if (!PROVIDERS.some((name) => fs.existsSync(meetingsPaths(name).own))) fs.rmSync(paths.dir, { recursive: true, force: true, maxRetries: 5 });
  if (!known) return null;
  const over = Boolean(saved?.ended_at); // it was over before, and there is no token left to end
  return { provider, label: NOTE_TAKERS[provider].label, ended: over || (await revokeSignIn(saved, { limitMs })) };
}

/** Disconnects every note-taker, for `disconnect` with no name and for signing out of agentmash. */
export async function disconnectAll(options) {
  const gone = [];
  for (const provider of PROVIDERS) gone.push(await disconnect(provider, options));
  return gone.filter(Boolean);
}
