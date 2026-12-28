// Shared files on this machine: what a person shares with their team, made ready before anyone is asked about it, what
// they are asked, and the requests, for the share_context and shared_context tools (mcp_server.mjs) and for
// `npx agentmash context` (cli/context.mjs). docs/plans/context/contract.md has the routes and the words, and
// mcp/test/context.test.mjs holds the copies here to it. How the person's yes is got is each surface's own.
//
// The person agrees to a preview, and what goes is that text byte for byte. So everything that would change it comes
// first, in this order: cleaned as the server keeps a text, with the characters nobody can see taken out, since the
// server refuses them and a person cannot find them; then its secrets masked (redactSecrets in lib.mjs); then
// measured. What was taken out and what was masked is counted and placed by line in the file as the person has it, so
// the preview can say where to look.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import * as lib from './lib.mjs';

/** CONTEXT_LIMITS (server/src/shared-context-contract.ts), by hand. */
const TITLE_MAX_CHARS = 200;
const SUMMARY_MAX_CHARS = 240;
const PEOPLE_MAX = 50;
const LIST_MAX = 100;

/** A shared text's utf-8 bytes, at most, once it is ready: CANVAS_LIMITS.item_text_max_bytes (lobby-contract.ts). */
export const SHARED_TEXT_MAX_BYTES = 64 * 1024;

/** Bytes of a text or a file that is looked at at all: what cleaning and masking take off is never half of it. */
const RAW_MAX_BYTES = 2 * SHARED_TEXT_MAX_BYTES;

/** What redactSecrets puts in a secret's place. */
const MASK = '[hidden]';

/**
 * What the server refuses in a text (itemTextProblem and hasUnseenChars in server/src/lobby-contract.ts), by hand:
 * format and tag characters and variation selectors (HIDDEN_CHARS_SOURCE), what draws as nothing (BLANK_FILLERS), and
 * control characters and halves of a surrogate pair, but a line break and a tab. The first group is what an emoji is
 * made of (EMOJI_PARTS), which stays. mcp/test/fixtures/shared-text.json holds the two to each other.
 */
const UNSEEN = new RegExp(
  '((?<=\\p{Extended_Pictographic}\\ufe0f?)\\u200d(?=\\p{Extended_Pictographic})|(?<=\\p{Extended_Pictographic})\\ufe0f)' +
    '|[\\p{Cf}\\u{E0000}-\\u{E007F}\\ufe00-\\ufe0f\\u{E0100}-\\u{E01EF}\\p{Default_Ignorable_Code_Point}\\u2800]' +
    '|(?![\\n\\t])[\\p{Cc}\\p{Cs}\\p{Zl}\\p{Zp}]',
  'gu'
);

/** `text` without what cannot be seen in it; `found(index)` hears of each. */
const withoutUnseen = (text, found) =>
  text.replace(UNSEEN, (match, emoji, index) => {
    if (emoji) return match;
    found(index);
    return '';
  });

const breaksIn = (text) => text.split('\n').length - 1;

/** The line each index of `text` is on, asked in rising order: each part of the text is read once. */
function lineAt(text) {
  let line = 1;
  let read = 0;
  return (index) => {
    line += breaksIn(text.slice(read, index));
    read = index;
    return line;
  };
}

/** Spaces at a line's end and line breaks at a text's, each looked for only where a run starts: LINE_END_BLANKS there. */
const LINE_END_BLANKS = /(?<![\t\p{Zs}])[\t\p{Zs}]+$/gmu;
const LAST_BREAKS = /(?<!\n)\n+$/;

/** Line numbers, in any order and as often as they come, as places: one a line, first to last. */
const onLines = (lines) => [...new Set(lines)].sort((a, b) => a - b).map((line) => ({ from: line, to: line }));

/**
 * A text as the server keeps it (cleanItemText: a leading byte order mark off, NFC, every line break as \n, no spaces
 * at a line's end, no blank line before the first or after the last), and without what it would refuse (UNSEEN).
 * `hidden` is how many of those there were and on which lines of the file; `above` the blank lines that went from the
 * top, which is what a line of `text` is further down in the file.
 */
function cleaned(value) {
  const source = String(value ?? '').replace(/^\uFEFF/, '').normalize('NFC').replace(/\r\n?|[\u2028\u2029]/g, '\n');
  const lines = [];
  const lineOf = lineAt(source);
  const seen = withoutUnseen(source, (index) => lines.push(lineOf(index)));
  // what was taken out may have held a space at a line's end, or a letter apart from its accent
  const trimmed = seen.normalize('NFC').replace(LINE_END_BLANKS, '');
  const above = /^\n*/.exec(trimmed)[0].length;
  return { text: trimmed.slice(above).replace(LAST_BREAKS, ''), hidden: { count: lines.length, places: onLines(lines) }, above };
}

/** A shared text cleaned (see `cleaned`): `{ text, hidden: { count, places: [{ from, to }] } }`. */
export function cleanSharedText(value) {
  const { text, hidden } = cleaned(value);
  return { text, hidden };
}

/**
 * How many secrets redactSecrets masked in `text` to make `masked`, and where, as lines of the file `above` lines
 * further down. A mask over several lines (a private key, a password under its name) leaves one, so the lines after it
 * would be numbered short: those are masked first here, with as many line breaks left as they had, and then every line
 * is held against its own. No places, only the count, should the lines still not pair up. `unfinishedKey` is the line
 * a private key with no end begins on, where there is one, since everything after it is masked with it.
 */
function maskedIn(text, masked, above) {
  if (masked === text) return { count: 0, places: [] };
  const marks = (line) => line.split(MASK).length - 1;
  const places = [];
  let count = 0;
  const unfinished = [];
  let kept = text;
  for (const pattern of lib.SECRET_PATTERNS ?? []) {
    const lineOf = lineAt(kept);
    kept = kept.replace(pattern, (...match) => {
      const breaks = breaksIn(match[0]);
      if (breaks === 0) return match[0];
      const from = above + lineOf(match.findLast((part) => typeof part === 'number'));
      places.push({ from, to: from + breaks });
      count += 1;
      if (/^-----BEGIN /.test(match[0]) && !match[0].includes('-----END ')) unfinished.push(from);
      return MASK + '\n'.repeat(breaks);
    });
  }
  const key = unfinished.length > 0 ? { unfinishedKey: Math.min(...unfinished) } : {};
  const before = kept.split('\n');
  const after = lib.redactSecrets(kept).split('\n');
  if (before.length !== after.length) return { count: Math.max(1, marks(masked) - marks(text)), places: [], ...key };
  const lines = [];
  before.forEach((line, i) => {
    if (line === after[i]) return;
    // a mask that took a [hidden] the line had already leaves as many as there were, and is a change all the same
    count += Math.max(1, marks(after[i]) - marks(line));
    lines.push(above + 1 + i);
  });
  const more = onLines(lines).filter(({ from }) => !places.some((p) => p.from <= from && from <= p.to));
  return { count, places: [...places, ...more].sort((a, b) => a.from - b.from), ...key };
}

/**
 * A text made ready to share: `{ text, bytes, hidden, masked, problem }`. `text` is what the person is shown and what
 * is sent; `hidden` and `masked` are `{ count, places: [{ from, to }] }`, what was taken out and what was masked, by
 * line in the file, `masked` with `unfinishedKey` too (maskedIn); `problem` is null, 'empty' or 'too_large'
 * (SHARED_TEXT_MAX_BYTES). A text far over that is not cleaned at all, and `text` is ''.
 */
export function prepareSharedText(value) {
  const raw = Buffer.byteLength(String(value ?? ''), 'utf8');
  if (raw > RAW_MAX_BYTES) return { text: '', bytes: raw, hidden: { count: 0, places: [] }, masked: { count: 0, places: [] }, problem: 'too_large' };
  const { text: seen, hidden, above } = cleaned(value);
  const text = lib.redactSecrets(seen);
  const bytes = Buffer.byteLength(text, 'utf8');
  return {
    text,
    bytes,
    hidden,
    masked: maskedIn(seen, text, above),
    problem: text === '' ? 'empty' : bytes > SHARED_TEXT_MAX_BYTES ? 'too_large' : null,
  };
}

/**
 * A title or a summary made ready the same way, as the one line it has to be (itemTitleProblem in lobby-contract.ts):
 * `{ text, hidden, masked, problem }`, the two in the middle counted, `problem` null, 'empty' or 'too_long' for more
 * than `max` characters.
 */
export function prepareSharedLine(value, max) {
  let hidden = 0;
  const line = String(value ?? '')
    .normalize('NFC')
    // a whole run of blanks at a time, so that a long one is read once
    .replace(/[\s\u0085]+/g, (run) => (/[\t\n\u000b\f\r\u0085\u2028\u2029]/.test(run) ? ' ' : run));
  const seen = withoutUnseen(line, () => (hidden += 1)).normalize('NFC').trim();
  const text = lib.redactSecrets(seen);
  return { text, hidden, masked: maskedIn(seen, text, 0).count, problem: text === '' ? 'empty' : [...text].length > max ? 'too_long' : null };
}

// ── who it is for ──────────────────────────────────────────────────────────

/** A name as two are compared: NFC, trimmed, case aside. */
export const nameText = (value) => (typeof value === 'string' ? value.normalize('NFC').trim().toLowerCase() : '');

/**
 * The people `names` mean, among `people`: rows of `{ login, display_name, is_you }`, the `members` of a place in GET
 * /shared-context and GET /decisions. A name is a login, its @ off, and only when it
 * is nobody's login the display name of exactly one person: a display name is what somebody calls themselves, so it
 * never stands before a login. `{ ok: true, logins, you }`, each login once in the order named, yourself left out and
 * `you` saying so; or, with one name in doubt, nobody at all: `{ ok: false, unknown: [name], doubtful: [{ name,
 * logins }] }`, for the answer to name who is there.
 */
export function matchPeople(names, people) {
  const rows = (Array.isArray(people) ? people : []).filter((p) => typeof p?.login === 'string' && p.login);
  const found = new Set();
  const unknown = [];
  const doubtful = [];
  for (const name of names) {
    const asked = nameText(name);
    const login = asked.replace(/^@/, '');
    const byLogin = rows.filter((p) => nameText(p.login) === login);
    const matches = byLogin.length > 0 ? byLogin : asked ? rows.filter((p) => nameText(p.display_name) === asked) : [];
    if (matches.length === 1) found.add(matches[0]);
    else if (matches.length === 0) unknown.push(name);
    else doubtful.push({ name, logins: matches.map((p) => p.login) });
  }
  if (unknown.length > 0 || doubtful.length > 0) return { ok: false, unknown, doubtful };
  const others = [...found].filter((p) => p.is_you !== true);
  return { ok: true, logins: others.map((p) => p.login), you: others.length < found.size };
}

// ── the file ───────────────────────────────────────────────────────────────

/** Files whose name says that they hold keys, or settings nobody shares. */
const KEY_NAMES = [
  /^\.env(\..*)?$/i,
  /\.env$/i,
  /\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx)$/i,
  /^id_/i,
  /^\.(netrc|npmrc|pypirc|pgpass|git-credentials|htpasswd)$/i,
];
const namedLikeKey = (name) => KEY_NAMES.some((pattern) => pattern.test(name));
const keyNameSaid = (name) => `${named(name)} is named like a key or an environment file, and those are not shared.`;
const tooLargeSaid = (name) => `${named(name)} is over ${SHARED_TEXT_MAX_BYTES / 1024} KB, which is the most a shared file can be.`;

/** A size as the contract's example has it, "3.1 KB", and under one the bytes. */
export const sizeWords = (bytes) => (bytes < 1024 ? `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}` : `${(bytes / 1024).toFixed(1)} KB`);

/**
 * Whether the lib.mjs beside this file says what ends a quotation (`unquoted`, the one list of those marks there is).
 * Beside one from before that, nothing somebody wrote can stand in a sentence of ours, so nothing is shared or listed.
 */
export const CAN_QUOTE = typeof lib.unquoted === 'function';

/** The first `max` characters of a line, cut where it is longer, or its last ones for `end`. */
function clipped(line, max, { end = false } = {}) {
  const chars = [...line];
  if (chars.length <= max) return line;
  return end ? `…${chars.slice(1 - max).join('').trimStart()}` : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/**
 * Words somebody wrote as they stand between quotation marks in a sentence a person trusts, `max` characters of them:
 * one line, with nothing unseen in it, no secret, and nothing that reads as the end of the quotation.
 */
export const inQuotes = (value, max, cut) => clipped(lib.unquoted(prepareSharedLine(value, Infinity).text), max, cut);
const TITLE_SAID = 80;
const PLACE_SAID = 60;
const PATH_SAID = 120;
/** A file's name or a title in a sentence of ours. */
const named = (name) => `"${inQuotes(name, TITLE_SAID)}"`;

/**
 * A file somebody named, read once: `{ name, text, path }`, or `{ said }`, the sentence that says why not. `folders`
 * are where a relative path may start, in order. The name is held to KEY_NAMES both as it was given and where a link
 * leads. The file is looked at and read through one descriptor, so what was looked at is what is read, and opened
 * without waiting, so a pipe cannot hold the call.
 */
export function readSharedFile(asked, folders) {
  const given = asked.startsWith('~/') ? path.join(os.homedir(), asked.slice(2)) : asked;
  const tries = path.isAbsolute(given) ? [given] : folders.map((folder) => path.resolve(folder, given));
  const found = tries.find((file) => fs.existsSync(file));
  if (!found) return { said: `There is no file "${inQuotes(asked, PATH_SAID, { end: true })}" on this machine.` };
  const name = path.basename(found);
  let fd = null;
  try {
    const real = fs.realpathSync(found);
    if (namedLikeKey(name) || namedLikeKey(path.basename(real))) return { said: keyNameSaid(name) };
    fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return { said: `${named(name)} is not a file.` };
    if (stat.size > RAW_MAX_BYTES) return { said: tooLargeSaid(name) };
    const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(fd));
    if (text.includes('\0')) return { said: `${named(name)} is not a text file.` };
    return { name, text, path: real };
  } catch (err) {
    // a TypeError is the decoder's: bytes that are no utf-8
    if (err instanceof TypeError) return { said: `${named(name)} is not a text file.` };
    return { said: `${named(name)} could not be read (${err?.code ?? 'unknown error'}).` };
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

const realpath = (file) => {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
};

/** `file`'s path from `folder`, links aside, or null for one that is not in it. */
function pathIn(folder, file) {
  const relative = path.relative(realpath(folder), file);
  return relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ? null : relative;
}

/** A path as the person knows it, with their home folder as ~. */
function homeward(file) {
  const inHome = pathIn(os.homedir(), file);
  return inHome === null ? file : path.join('~', inHome);
}

/**
 * Which file it is, where its title alone does not say so: the real one, with every link on the way followed, so what a
 * link in the repository leads to elsewhere is said to be outside it. Null where the title, as it is `said`, is all of
 * the path.
 */
function whichFile(file, root, said) {
  const inRoot = pathIn(root, file);
  const words = inQuotes(inRoot ?? homeward(file), PATH_SAID, { end: true });
  if (inRoot !== null && words === said) return null;
  return fill(inRoot === null ? REVIEW_WORDS.outside : REVIEW_WORDS.inside, { path: words });
}

/**
 * A file's name as one word of a command a person copies into their shell, or `<file>` where no quoting is safe there.
 * In single quotes nothing runs, so everywhere but on Windows any name can stand in them. PowerShell runs `$(…)` and a
 * backtick inside double quotes, and cmd fills in %NAME% whatever the quotes, so there a name stands only when it is
 * plain. A name with a line break would be entered as it is pasted, and one with characters nobody sees is not the file
 * it reads as; one that begins with a dash would be read as an option.
 */
export function shellWord(name, platform = process.platform) {
  const windows = platform === 'win32';
  if (/[\p{C}\p{Zl}\p{Zp}]/u.test(name) || name === '' || name.startsWith('-')) return '<file>';
  if (windows) return /^[\w.:\\/~+][\w.:\\/~+@-]*$/.test(name) ? name : '<file>';
  return /^(~\/)?[\w.,:/@%+-]+$/.test(name) ? name : `'${name.replace(/'/g, "'\\''")}'`;
}

// ── the requests ───────────────────────────────────────────────────────────
//
// `ask(method, path, body)` is each surface's own: it signs in as the person and answers `{ ok: true, data }` or
// `{ ok: false, reason, status, code, said, detail, body }`, `body` the refusal's own, and never throws.

export const SHARED_CONTEXT = '/api/v1/lobby/shared-context';
const SHARE_ID = /^cx_[A-Za-z0-9_-]{22}$/;
/** The 404 codes of shared files and decisions: one with any other code is a server that has no such path. */
const OWN_404 = new Set(['context_not_found', 'decision_not_found', 'space_not_found', 'room_not_found', 'recipient_not_member']);

/** Whether a failed answer is that of a server without these routes, or with them turned off. */
export const hasNoRoutes = (answer) => answer.reason === 'http_error' && answer.status === 404 && !OWN_404.has(answer.code);

export const CONTEXT_WORDS = {
  noFiles: 'This server does not share files yet.',
  updateToRead: 'Update agentmash on this machine to read shared files.',
  updateToShare: 'Update agentmash on this machine to share files.',
  /** Above anything a server in stub mode answers: it is nobody's file, and is never shown as one. */
  stub: 'This server only answers with examples: nothing here is real, and nothing is sent.',
};

/** What is said of a server where hasNoRoutes is so. */
export const NO_ROUTES = CONTEXT_WORDS.noFiles;

export const query = (key, more = {}) => new URLSearchParams({ ...key, ...more }).toString();
/** What a teammate or an agent wrote, quoted in an answer an agent reads. */
export const quoted = (value, max = 60) => `"${lib.unquoted(lib.sanitizeTeammateText?.(value, max) ?? '')}"`;
export const listOf = (value) => (Array.isArray(value) ? value : []);

/**
 * Where a repository's files are shared: `{ key }` as every route takes it, `{ space }` or `{ room }`. A space is the one
 * `named`, else the only one that holds the room; `{ which }` are the several there are, `{ notOne }` those there are when
 * `named` is none of them; `{ failure }` is an answer that failed. On a server without spaces, and in a repository that is
 * in none, it is the room. `you` beside any of them is who asks, where the server said it, and `spaces` those they are in.
 */
export async function placeOf(ask, room, named) {
  const spaces = await ask('GET', '/api/v1/lobby/spaces');
  if (!spaces.ok && !(spaces.reason === 'http_error' && spaces.status === 404)) return { failure: spaces };
  const who = { you: isLogin(spaces.data?.you) ? spaces.data.you : null, spaces: listOf(spaces.data?.spaces).filter((s) => typeof s?.id === 'string') };
  const holding = who.spaces.filter((s) => listOf(s.rooms).some((r) => r?.room_ref === room && r.you_open === true));
  if (named !== undefined) {
    const space = holding.find((s) => s.id === named.trim() || nameText(s.name) === nameText(named));
    return space ? { key: { space: space.id }, ...who } : { notOne: holding, ...who };
  }
  if (holding.length > 1) return { which: holding, ...who };
  return { key: holding.length === 1 ? { space: holding[0].id } : { room }, ...who };
}

/** A login as GitHub makes them, an enterprise's with its underscore: nothing else goes into a sentence without quotes. */
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const isLogin = (value) => typeof value === 'string' && LOGIN.test(value);

/**
 * The person's own shares in a place (`list` 'sent') or those with them there ('received'), newest first, and its people
 * as matchPeople reads them: `{ place, people, unnamed, items, stub }`, or `{ failure }`. `unnamed` is how many are there
 * whose login cannot be said (LOGIN). The people come from here and from no route that leaves a line in an audit, since a
 * preview is nobody's business but the person's. A page holds every live one of theirs there can be (LIST_MAX), but those
 * taken back stay in the list too, so it is read on, `pages` at most: a live one further back is answered with a 409 when
 * the file is sent, and never sent twice.
 */
async function sharesIn(ask, key, list, { pages = 10 } = {}) {
  const items = [];
  let place = null;
  let members = null;
  let stub = false;
  let before = null;
  for (let page = 0; page < pages; page++) {
    const answer = await ask('GET', `${SHARED_CONTEXT}?${query(key, { list, limit: LIST_MAX, ...(before ? { before } : {}) })}`);
    if (!answer.ok) return { failure: answer };
    place ??= answer.data?.place;
    members ??= listOf(answer.data?.members);
    stub ||= answer.data?.source === 'stub';
    items.push(...listOf(answer.data?.[list]?.items));
    before = answer.data?.[list]?.next;
    if (typeof before !== 'string') break;
  }
  const people = listOf(members).filter((p) => isLogin(p?.login));
  return { place, people, unnamed: listOf(members).length - people.length, items, stub };
}

// ── what the person is asked ───────────────────────────────────────────────

/** The contract's sentences (review-words), in the order they are said. */
export const REVIEW_WORDS = {
  send: 'To {people} in "{place}": "{title}", {size}.',
  send_everyone: 'To everyone in "{place}", now and later: "{title}", {size}.',
  inside: 'It is "{path}" in this repository.',
  outside: 'It is "{path}", outside this repository.',
  written: 'The agent wrote this text here, so it is no file of yours. It begins: "{start}"',
  masked_one: '1 secret is masked, on line {line}.',
  masked: '{count} secrets are masked, on lines {lines}.',
  unfinished_key: 'A private key begins on line {line} and has no end, so everything after it is masked too.',
  hidden_one: '1 character nobody can see is taken out, on line {line}.',
  hidden: '{count} characters nobody can see are taken out, on lines {lines}.',
  version: 'It replaces version {version}.',
  gains: 'New to it: {people}.',
  loses: 'No longer has it: {people}.',
  about: 'Their agents read about it: "{summary}"',
  same: 'They have this version already, so there is nothing to send.',
  take_back: '"{title}" is taken back from {people}. A session that has read it keeps what it read.',
  take_back_theirs: '{sender} shared "{title}". It is taken back from {people}. A session that has read it keeps what it read.',
  preview:
    'Nothing was done yet. {message} Ask the person. After their yes, call {tool} with confirm "{token}" within 10 minutes.',
};
/** How much of a text the agent wrote the person is shown before it goes. */
const START_CHARS = 300;

/** A sentence with its {words} filled in. */
export const fill = (sentence, words) => sentence.replace(/\{(\w+)\}/g, (_, word) => String(words[word] ?? ''));

/** "bob", "bob and carol", "bob, carol and dave". */
export const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** How many places a sentence names before it only counts them. */
const PLACES_SAID = 12;

/** Places by line, "3, 14 to 20 and 31". */
function lineWords(places) {
  const said = places.slice(0, PLACES_SAID).map(({ from, to }) => (from === to ? String(from) : `${from} to ${to}`));
  return places.length > PLACES_SAID ? `${said.join(', ')} and ${places.length - PLACES_SAID} more` : listed(said);
}

/**
 * What was masked or taken out, by the contract's sentence for one and for several, or null for nothing. One over
 * several lines (a private key) is on lines, and one whose place is not known is on none.
 */
function countWords(one, several, { count, places }) {
  if (count === 0) return null;
  const words = fill(count === 1 ? one : several, { count, line: lineWords(places), lines: lineWords(places) });
  if (places.length === 0) return words.replace(/, on lines? \.$/, '.');
  return count === 1 && places[0].from !== places[0].to ? words.replace(', on line ', ', on lines ') : words;
}

const byLogin = (logins) => [...logins].sort();
const sameAudience = (a, b) => JSON.stringify(a === 'everyone' ? a : byLogin(a)) === JSON.stringify(b === 'everyone' ? b : byLogin(b));
/** What makes two titles of one sender in one place the same share: titleKey in shared-context-contract.ts. */
const titleKey = (title) => title.normalize('NFC').trim().toLowerCase();
const isLive = (share) => share?.taken_back_at === undefined;
const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** A place's name as a sentence says it. */
const placeName = (place) => inQuotes(place?.name, PLACE_SAID) || 'this project';

/** The first line of a text that has words, as its summary where nobody wrote one. */
const firstWords = (text) => clipped((text.split('\n').find((line) => /[\p{L}\p{N}]/u.test(line)) ?? '').trim(), SUMMARY_MAX_CHARS);

/** How many of a place's people an answer names. */
const PEOPLE_SAID = 20;

/** The people of a place as a sentence lists them, each with the name they go by where that is another. */
function peopleWords(people) {
  const said = people.slice(0, PEOPLE_SAID).map((p) => {
    const name = lib.sanitizeTeammateText?.(p.display_name ?? '', 60) ?? '';
    return name && nameText(name) !== nameText(p.login) ? `${p.login} (${quoted(name)})` : p.login;
  });
  return people.length > PEOPLE_SAID ? `${said.join(', ')} and ${people.length - PEOPLE_SAID} more` : listed(said);
}

/**
 * Who has any of `shares` in a place whose other people are `others`, and `unnamed` more: `{ everyone, logins, unnamed }`,
 * the logins a question can name and how many people it can only count. Every sentence on who gets a file, loses it or
 * has it taken back goes by this, so that nobody is left out of one unsaid.
 */
function holdersOf(shares, { others, unnamed }) {
  const everyone = shares.some((share) => share.to === 'everyone');
  // a `to` that is no list names nobody
  const named = shares.flatMap(({ to }) => (to === 'everyone' ? [] : Array.isArray(to) ? to : [null]));
  // one login written in two ways is one person, as the newest share has it
  const logins = new Map([...named.filter(isLogin), ...(everyone ? others.map((p) => p.login) : [])].reverse().map((login) => [nameText(login), login]));
  return { everyone, logins: byLogin(logins.values()), unnamed: new Set(named.filter((login) => !isLogin(login)).map(String)).size + (everyone ? unnamed : 0) };
}

/** People as a sentence names them, those it cannot name by how many they are. */
const namedOrCounted = (logins, unnamed) =>
  listed([...logins, ...(unnamed === 0 ? [] : [unnamed === 1 ? '1 person whose login cannot be shown' : `${unnamed} people whose logins cannot be shown`])]);

/**
 * Whom `to` names among the `people` of a place, `others` without yourself: `{ to }` as the server takes it, or `{ said }`.
 * With `alone` it may be nobody but yourself, `[]`, and `what` is what goes to them.
 */
export function audienceOf(to, { people, others, unnamed, place }, { alone = false, what = 'A file' } = {}) {
  const names = listOf(to).filter((name) => typeof name === 'string' && name.trim());
  const everyone = names.filter((name) => nameText(name) === 'everyone').length;
  if (everyone > 0 && everyone < names.length) return { said: 'Say either everyone or names, not both.' };
  if (everyone > 0) return unnamed === 0 ? { to: 'everyone' } : { said: `Somebody in "${place}" has a login that cannot be shown, so say names and not everyone.` };
  const there = `The people in "${place}" are ${peopleWords(others)}.`;
  const matched = matchPeople(names, people);
  if (!matched.ok) {
    const unknown = matched.unknown.length ? [`Nobody in "${place}" is called ${listed(matched.unknown.map((name) => quoted(name)))}.`] : [];
    const doubtful = matched.doubtful.map(({ name, logins }) => `${quoted(name)} is ${logins.length} people, ${listed(logins)}: say which login.`);
    return { said: [...unknown, ...doubtful, there].join(' ') };
  }
  if (matched.logins.length === 0 && !alone) return { said: `Say who it is for: names, or everyone. ${there}` };
  if (matched.logins.length > PEOPLE_MAX) return { said: `${what} goes to ${PEOPLE_MAX} people at most, or to everyone.` };
  return { to: byLogin(matched.logins) };
}

/**
 * The title and the text of what is to be shared, as `input` gives them: `{ title, text, path }`, `text` as
 * prepareSharedText has it and null for a title alone, or `{ said }`.
 */
function sourceOf(input, folders) {
  if (input.file !== undefined && input.text !== undefined) return { said: 'Give file or text, not both.' };
  if (input.file === undefined && input.title === undefined) {
    return { said: input.text === undefined ? 'Give file (a path), text with title, or title alone to change who has it.' : 'Give the text a title too.' };
  }
  const read = input.file === undefined ? null : readSharedFile(input.file, folders);
  if (read?.said) return read;
  const { text: title, problem } = prepareSharedLine(input.title ?? read.name, TITLE_MAX_CHARS);
  if (problem) return { said: problem === 'empty' ? 'The title is empty.' : `The title is over ${TITLE_MAX_CHARS} characters.` };
  if (namedLikeKey(title)) return { said: keyNameSaid(title) };
  if (!read && input.text === undefined) return { title, text: null, path: null };
  const text = prepareSharedText(read ? read.text : input.text);
  if (text.problem) return { said: text.problem === 'empty' ? `${named(title)} is empty.` : tooLargeSaid(title) };
  return { title, text, path: read?.path ?? null };
}

/**
 * What sharing `input` would do, with nothing sent: `{ review }`, or `{ said }`, a sentence for why there is nothing to
 * ask, or `{ failure }`, `{ which }` or `{ notOne }` (placeOf). `input` is `{ file } | { text, title } | { title }` with
 * `to`, `about` and `space`; `folders` are where a relative path may start, and `root` the repository.
 *
 * The review is `{ kind: 'send', message, title, people, place, stub, request, sameAs, input }`: `message` is all a
 * person reads before their yes, and `request` is the body that goes when they give it, byte for byte. `sameAs` is the
 * sha256 of the text the team has, when that is the text there is and only its people change.
 */
export async function reviewShare(ask, { room, folders, root, input }) {
  const source = sourceOf(input, folders);
  if (source.said) return source;
  const { title, text } = source;
  const about = input.about === undefined ? null : prepareSharedLine(input.about, SUMMARY_MAX_CHARS);
  if (about?.problem === 'too_long') return { said: `about is over ${SUMMARY_MAX_CHARS} characters: say it in a sentence or two.` };

  const where = await placeOf(ask, room, input.space);
  if (!where.key) return where;
  const sent = await sharesIn(ask, where.key, 'sent');
  if (sent.failure) return sent;
  const place = placeName(sent.place);
  const { people, unnamed } = sent;
  const others = people.filter((p) => p.is_you !== true);
  // the repository is open to them, and the space it is in is not theirs
  if (others.length === people.length) return { said: `You are not in "${place}" yourself, so you cannot share anything there.` };
  if (others.length === 0) return { said: `You are alone in "${place}", so there is nobody to share with yet. add-teammate brings somebody in.` };

  // two repositories that came into one space can each have brought one of this title: a send goes on with the newest and
  // takes the place of all of them ("Whose a share is"), so it is never nothing
  const live = sent.items.filter((share) => isLive(share) && titleKey(share.title) === titleKey(title));
  const current = live[0] ?? null;
  if (!text && !current) return { said: `You share nothing called ${named(title)} here. Give file, or text with title.` };
  // with nobody named it goes to those who have it, when every one of them can be named to the person
  const have = holdersOf(live, { others, unnamed });
  const kept = have.unnamed === 0 && have.logins.length > 0 && (have.everyone || have.logins.length <= PEOPLE_MAX);
  const audience = kept && !listOf(input.to).length ? { to: have.everyone ? 'everyone' : have.logins } : audienceOf(input.to, { people, others, unnamed, place });
  if (audience.said) return !listOf(input.to).length && have.unnamed > 0 ? { said: `Somebody who has ${named(title)} has a login that cannot be shown. ${audience.said}` } : audience;
  const { to } = audience;

  const summary = about && !about.problem ? about.text : text ? firstWords(text.text) || title : current.summary;
  const sameText = current !== null && (!text || sha256(text.text) === current.sha256);
  if (live.length === 1 && sameText && sameAudience(to, current.to) && (text || summary === current.summary)) return { said: REVIEW_WORDS.same };

  const get = to === 'everyone' ? others.map((p) => p.login) : to;
  const without = (these, those) => byLogin(these.filter((login) => !those.some((other) => nameText(other) === nameText(login))));
  const gains = current ? namedOrCounted(without(get, have.logins), 0) : '';
  const loses = current ? namedOrCounted(without(have.logins, get), have.unnamed) : '';
  const size = sizeWords(text ? text.bytes : current.bytes);
  const say = (sentence, words) => fill(REVIEW_WORDS[sentence], words);
  const file = { title: inQuotes(title, TITLE_SAID), size, place };
  const message = [
    to === 'everyone' ? say('send_everyone', file) : say('send', { ...file, people: listed(to) }),
    source.path !== null && whichFile(source.path, root ?? folders[0], file.title),
    input.text !== undefined && say('written', { start: inQuotes(text.text, START_CHARS) }),
    text && countWords(REVIEW_WORDS.masked_one, REVIEW_WORDS.masked, text.masked),
    text?.masked.unfinishedKey && say('unfinished_key', { line: text.masked.unfinishedKey }),
    text && countWords(REVIEW_WORDS.hidden_one, REVIEW_WORDS.hidden, text.hidden),
    current && (!sameText || live.length > 1) && say('version', { version: current.version }),
    gains && say('gains', { people: gains }),
    loses && say('loses', { people: loses }),
    say('about', { summary: inQuotes(summary, SUMMARY_MAX_CHARS) }),
  ];
  return {
    review: {
      kind: 'send',
      message: message.filter(Boolean).join(' '),
      title,
      people: to,
      place,
      stub: sent.stub,
      request: {
        ...where.key,
        title,
        ...(text && !sameText ? { text: text.text } : {}),
        summary,
        to,
        expect: current ? { id: current.id, version: current.version, to: current.to } : null,
      },
      sameAs: text && sameText ? current.sha256 : null,
      input,
    },
  };
}

/** What the person left behind: their live shares in places they no longer open, `{ items, stub }` or `{ failure }`. */
async function leftBehind(ask) {
  const answer = await ask('GET', `${SHARED_CONTEXT}?left=1`);
  return answer.ok ? { items: listOf(answer.data?.left), stub: answer.data?.source === 'stub' } : { failure: answer };
}

/**
 * Whether a place only turns this person away, as one they are not in does: what is looked for may still be in another. A
 * server that was asked too often (429) says nothing of the place.
 */
const turnedAway = (failure) => failure.reason === 'http_error' && failure.status < 500 && failure.status !== 429 && !hasNoRoutes(failure);

/** Lists of places asked for at once, where every place the person is in is looked through. */
const PLACES_AT_ONCE = 8;

/**
 * The share `id` among those teammates have shared with the person, in every place they are in: `{ share, place, stub,
 * manages }`, null for none, or `{ failure }`. Only the lists are asked for: whoever reads somebody else's file has opened
 * it, and its sender is told so. `manages` is whether they can take back what went to everyone there, which is for whoever
 * can push to the space's first repository, or to the one in no space (Places.manages in server/src/places.ts).
 */
async function teammatesShare(ask, { key, spaces, id }) {
  const lookIn = async (places) => {
    for (let i = 0; i < places.length; i += PLACES_AT_ONCE) {
      const lists = await Promise.all(places.slice(i, i + PLACES_AT_ONCE).map(async ({ key, manages }) => ({ ...(await sharesIn(ask, key, 'received', { pages: 100 })), manages })));
      for (const { items, place, stub, manages } of lists) {
        const share = items?.find((one) => one.id === id);
        if (share) return { share, place, stub, manages };
      }
      const failed = lists.find((list) => list.failure && !turnedAway(list.failure));
      if (failed) return { failure: failed.failure };
    }
    return null;
  };
  const inSpaces = await lookIn(spaces.map((space) => ({ key: { space: space.id }, manages: space.you_can_manage === true })));
  if (inSpaces) return inSpaces;
  const repos = await ask('GET', '/api/v1/lobby/spaces/repos');
  if (!repos.ok && !(repos.reason === 'http_error' && repos.status === 404)) return { failure: repos };
  const alone = listOf(repos.data?.repos)
    .filter((repo) => typeof repo?.room_ref === 'string' && repo.you_open === true && repo.in_space === false)
    .map((repo) => ({ key: { room: repo.room_ref }, manages: repo.you_can_push === true }));
  // a server that names no repositories still has this one
  if (key?.room && !alone.some((place) => place.key.room === key.room)) alone.unshift({ key, manages: false });
  return lookIn(alone);
}

/**
 * The share `id` that is the person's to take back, wherever it is: `{ share, place, stub }`, `{}` for none, or
 * `{ failure }`. One of their own is looked for in this repository's place, then read by its id, which for its sender
 * counts as nothing, then among what they left behind. Before it is read it is looked for among what teammates shared
 * (teammatesShare): one of those that went to everyone is also for whoever manages the place to take back, and `sender` is
 * whose it is. The id is enough, so no repository (`room` is ''), one in several spaces, or a place that turns them away only
 * leaves out the first of these. `place` is not known of one read by its id or left behind.
 */
async function shareToTakeBack(ask, { room, id, space }) {
  const where = await placeOf(ask, room, space);
  if (where.failure) return where;
  let { you } = where;
  const key = room && where.key ? where.key : null;
  if (key) {
    const sent = await sharesIn(ask, key, 'sent');
    if (sent.failure && !turnedAway(sent.failure)) return sent;
    const share = sent.items?.find((one) => one.id === id);
    if (share) return { share, place: sent.place, stub: sent.stub };
    you ??= sent.people?.find((p) => p.is_you === true)?.login ?? null;
  }
  const theirs = await teammatesShare(ask, { key, spaces: where.spaces, id });
  if (theirs?.failure) return theirs;
  if (theirs) return theirs.share.to === 'everyone' && theirs.manages ? { ...theirs, sender: String(theirs.share.sender ?? '') } : {};
  // it is in no list of theirs, so what is read here is nobody's but the person's own
  if (you) {
    const read = await ask('GET', `${SHARED_CONTEXT}/${id}`);
    const share = read.ok ? read.data?.share : read.code === 'context_taken_back' ? read.body : null;
    if (share) return nameText(String(share.sender ?? '')) === nameText(you) ? { share, place: null, stub: read.data?.source === 'stub' } : {};
    if (!read.ok && read.code !== 'context_not_found') return { failure: read };
  }
  const left = await leftBehind(ask);
  return left.failure ? left : { share: left.items.find((one) => one.id === id), place: null, stub: left.stub };
}

/** What taking share `id` back would do, as reviewShare answers: `{ kind: 'take_back', message, id, title, people, stub, input }`. */
export async function reviewTakeBack(ask, { room, id, space }) {
  if (!SHARE_ID.test(id)) return { said: `${quoted(id)} is not the id of a shared file.` };
  const { share: found, place, stub, sender, failure } = await shareToTakeBack(ask, { room, id, space });
  if (failure) return { failure };
  if (!found) return { said: 'You share no file with that id. Only the person who shared a file can take it back.' };
  if (!isLive(found)) return { said: `${named(found.title)} was ${takenBackWords(found.taken_back_at)} already.` };
  // a share left behind says nothing of its people, and one read by its id not where it is
  const have = holdersOf(found.to === undefined ? [] : [found], { others: [], unnamed: 0 });
  const people = have.everyone && place ? `everyone in "${placeName(place)}"` : (!have.everyone && namedOrCounted(have.logins, have.unnamed)) || 'everybody who has it';
  const words = { title: inQuotes(found.title, TITLE_SAID), people };
  const message =
    sender === undefined
      ? fill(REVIEW_WORDS.take_back, words)
      : fill(REVIEW_WORDS.take_back_theirs, { ...words, sender: isLogin(sender) ? sender : namedOrCounted([], 1) });
  return { review: { kind: 'take_back', message, id, title: found.title, people, stub, input: { take_back: id, space } } };
}

/**
 * Whether the file of a review is still what it was when the person was shown it: `{ same }`, or `{ said }` when it can
 * no longer be read. A review of no file always is.
 */
export function fileUnchanged(review, folders) {
  if (review.kind !== 'send' || review.input.file === undefined) return { same: true };
  const now = sourceOf(review.input, folders);
  if (now.said) return now;
  const { text } = review.request;
  return { same: now.title === review.title && (text === undefined ? sha256(now.text.text) === review.sameAs : now.text.text === text) };
}

/** What each review asks, and its two answers ("Asking the person"): only `yes` does anything, and `no` is shown first. */
export const QUESTIONS = {
  send: { title: 'Send it?', no: 'do not send', yes: 'send' },
  take_back: { title: 'Take it back?', no: 'leave it', yes: 'take back' },
};

/** Does what the person said yes to: the answer to the one request that writes. */
export const carryOut = (ask, review) =>
  review.kind === 'send' ? ask('POST', SHARED_CONTEXT, review.request) : ask('DELETE', `${SHARED_CONTEXT}/${review.id}`);

// ── tokens, where a client cannot ask ──────────────────────────────────────

const TOKEN_MS = 10 * 60_000;
/** Reviews kept at once: each holds a text, and a person answers one at a time. */
const TOKENS_MAX = 20;

/**
 * What a client that cannot ask the person confirms with: a random token for one whole review, kept in this process for
 * ten minutes. `take` gives the review back and forgets it in the same step, so a token is used up before anything is
 * awaited, whatever becomes of the sending.
 */
export function reviewTokens({ now = Date.now } = {}) {
  const kept = new Map();
  const dropOld = () => {
    for (const [token, { until }] of kept) if (until <= now()) kept.delete(token);
  };
  return {
    give(review) {
      dropOld();
      while (kept.size >= TOKENS_MAX) kept.delete(kept.keys().next().value);
      const token = crypto.randomBytes(12).toString('base64url');
      kept.set(token, { review, until: now() + TOKEN_MS });
      return token;
    },
    take(token) {
      dropOld();
      const held = kept.get(token);
      kept.delete(token);
      return held?.review ?? null;
    },
  };
}

// ── lists, and one file ────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "21 December" in the reader's own time, with the year when it is another. */
export function dayWords(iso, now = new Date()) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'an unknown day';
  const day = `${at.getDate()} ${MONTHS[at.getMonth()]}`;
  return at.getFullYear() === now.getFullYear() ? day : `${day} ${at.getFullYear()}`;
}
export const takenBackWords = (iso) => `taken back on ${dayWords(iso)}`;

/** One person's progress: personWords in shared-context-contract.ts, with the name in front where that has none. */
export function personWords({ login, state, opened_sessions: sessions, earlier }, version) {
  if (state === 'not_delivered') return earlier === undefined ? `${login}: not delivered yet` : `${login} has version ${earlier}, not version ${version} yet`;
  if (state === 'told') return `${login}'s agent was told of it`;
  return `${login}'s agent opened it${sessions === 0 ? '' : ` in ${sessions} ${sessions === 1 ? 'session' : 'sessions'}`}`;
}

/** A share to everyone: totalsWords in shared-context-contract.ts. */
export function totalsWords({ people_told: told, people_opened: opened, sessions_opened: sessions }) {
  if (told === 0) return 'not delivered yet';
  const people = `${told} ${told === 1 ? 'person was' : 'people were'} told of it`;
  if (opened === 0) return people;
  return `${people}, ${opened} opened it${sessions === 0 ? '' : ` in ${sessions} ${sessions === 1 ? 'session' : 'sessions'}`}`;
}

/** How far one of the person's own shares got. */
export function progressWords(share) {
  if (!isLive(share)) return takenBackWords(share.taken_back_at);
  if (Array.isArray(share.to) && share.to.length === 0) return 'nobody has it any more';
  if (share.totals) return totalsWords(share.totals);
  return listOf(share.people).map((person) => personWords(person, share.version)).join(', ') || 'not delivered yet';
}

/**
 * What was shared with the person and by them in a place, `max` in all, each list newest first and neither pushed out by
 * the other: `{ place, stub, received, sent, muted, more, left }`, or `{ failure }`. Files of a muted sender are counted
 * in `muted` and left out, unless `withMuted`; `more` says that there are others. `left` is what the person left behind
 * (leftBehind), which nothing else tells them of; none when it could not be asked.
 */
export async function sharedHere(ask, key, { max, withMuted = false }) {
  const [answer, left] = await Promise.all([ask('GET', `${SHARED_CONTEXT}?${query(key, { limit: LIST_MAX })}`), leftBehind(ask)]);
  if (!answer.ok) return { failure: answer };
  const { place, source, received: toYou, sent: byYou } = answer.data ?? {};
  const all = listOf(toYou?.items);
  const received = withMuted ? all : all.filter((share) => share.muted !== true);
  const sent = listOf(byYou?.items);
  const half = Math.floor(max / 2);
  const shown = { received: received.slice(0, Math.max(half, max - sent.length)), sent: sent.slice(0, Math.max(max - half, max - received.length)) };
  const cut = shown.received.length < received.length || shown.sent.length < sent.length;
  return { place, stub: source === 'stub', ...shown, muted: all.length - received.length, more: cut || Boolean(toYou?.next) || Boolean(byYou?.next), left: left.items ?? [] };
}

/** Shares with the person that the App names; the rest are counted. The pane has the same in its connection.mjs. */
const NEWEST_SAID = 3;

/**
 * What is with the person here, for the App: `{ stub, count, more, newest: [{ title, sender }] }`, or `{ failure }`,
 * without what was taken back and what a muted person sent. `more` is for a list longer than one page.
 */
export async function sharedWithYou(ask, key) {
  const answer = await ask('GET', `${SHARED_CONTEXT}?${query(key, { list: 'received', limit: LIST_MAX })}`);
  if (!answer.ok) return { failure: answer };
  const { source, received } = answer.data ?? {};
  const live = listOf(received?.items).filter((share) => isLive(share) && share.muted !== true);
  return { stub: source === 'stub', count: live.length, more: Boolean(received?.next), newest: live.slice(0, NEWEST_SAID).map(({ title, sender }) => ({ title, sender })) };
}

/**
 * One shared file for the agent of whoever asks: `{ wrapped, stub }`, the text as wrapSharedText (lib.mjs) gives it, or
 * `{ said }` or `{ failure }`. Beside a lib.mjs from before that function there is no text, and the server is not asked,
 * since asking is what counts as opening. `session` is this conversation's id, where it has one the hooks report by.
 */
export async function readShared(ask, id, { session = null } = {}) {
  if (typeof lib.wrapSharedText !== 'function') return { said: CONTEXT_WORDS.updateToRead };
  if (!SHARE_ID.test(id)) return { said: `${quoted(id)} is not the id of a shared file.` };
  const answer = await ask('GET', `${SHARED_CONTEXT}/${id}${session ? `?${query({ session })}` : ''}`);
  if (!answer.ok) {
    if (answer.code !== 'context_taken_back') return { failure: answer };
    const { sender, title, taken_back_at: at } = answer.body ?? {};
    // not by whom: whoever manages the place can take back what went to everyone there
    return { said: `${quoted(title, 80)} from ${lib.sanitizeTeammateText(sender, 60)} was taken back on ${dayWords(at)}.` };
  }
  const { sender, title, version, text } = answer.data?.share ?? {};
  const wrapped = lib.wrapSharedText({ sender, title, version, text });
  if (!wrapped) return { failure: { ok: false, reason: 'bad_response', detail: 'the file came back without its text' } };
  return { wrapped, stub: answer.data.source === 'stub' };
}
