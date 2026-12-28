// The wrapped readers against scrubbed copies of each agent's real format
// (fake paths, placeholder text): what they count, what they skip, and that
// nothing but the counted fields comes out of them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as claude from '../wrapped/sources/claude.mjs';
import * as codex from '../wrapped/sources/codex.mjs';
import * as gemini from '../wrapped/sources/gemini.mjs';
import * as antigravity from '../wrapped/sources/antigravity.mjs';
import * as cursor from '../wrapped/sources/cursor.mjs';
import { decode, int, str, sub } from '../wrapped/sources/protobuf.mjs';
import { createWordCounter, wordsOf, phraseOf, typedText, claudePromptText, scanClaudePrompts, countClaudePrompts, isPick } from '../wrapped/words.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.join(HERE, 'fixtures', 'wrapped', 'home');
const env = { home: HOME, platform: 'darwin', vars: {} };
const range = { start: Date.UTC(2026, 0, 1), end: Date.UTC(2027, 0, 1) };
const sum = (t) => t.input + t.output + t.cacheWrite + t.cacheRead + t.reasoning;
const FIELDS = ['agent', 'model', 'session', 't', 'tokens'];

test('claude: assistant usage only, streamed copies and resumed copies once, synthetic skipped', async () => {
  const { events } = await claude.read(env, range);
  assert.deepEqual(
    events.map((e) => e.model),
    ['claude-opus-5-5', 'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5-5']
  );
  // the user line's toolUseResult usage (999,999) never counts
  assert.ok(events.every((e) => sum(e.tokens) < 999999 * 2));
  for (const e of events) assert.deepEqual(Object.keys(e).sort(), FIELDS);
});

test('claude: thinking is split out of output, never added', async () => {
  const { events } = await claude.read(env, range);
  const first = events[0];
  assert.deepEqual(first.tokens, { input: 10, output: 150, cacheWrite: 1000, cacheRead: 5000, reasoning: 50 });
  assert.equal(sum(first.tokens), 10 + 200 + 1000 + 5000);
});

test('claude: a call with several iterations counts every iteration', async () => {
  const { events } = await claude.read(env, range);
  const iter = events.find((e) => e.tokens.cacheWrite > 500000);
  assert.deepEqual(iter.tokens, { input: 4, output: 994, cacheWrite: 516983, cacheRead: 637029, reasoning: 0 });
});

test('claude: subagent transcripts count under their parent session', async () => {
  const { events } = await claude.read(env, range);
  const sub = events.find((e) => e.model === 'claude-haiku-5-5');
  assert.equal(sub.session, 's-one');
});

test('claude: detect counts top-level sessions from names and dates only', () => {
  const d = claude.detect(env, { start: 0, end: Date.now() });
  assert.equal(d.installed, true);
  assert.equal(d.sessions, 2);
});

test('claude: a dedupe keeps the same copy whatever order files were read in', () => {
  const a = { t: 5, session: 'b', key: 'm:r', agent: 'claude-code' };
  const b = { t: 5, session: 'a', key: 'm:r', agent: 'claude-code' };
  assert.equal(claude.dedupe([{ ...a }, { ...b }])[0].session, 'a');
  assert.equal(claude.dedupe([{ ...b }, { ...a }])[0].session, 'a');
});

test('claude: CLAUDE_CONFIG_DIR folders are read too', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-claude-'));
  try {
    const dir = path.join(tmp, 'cfg', 'projects', 'p');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(HOME, '.claude', 'projects', '-Users-me-app', 's-two.jsonl'), path.join(dir, 's-three.jsonl'));
    const { events } = await claude.read({ home: path.join(tmp, 'nohome'), platform: 'linux', vars: { CLAUDE_CONFIG_DIR: path.join(tmp, 'cfg') } }, range);
    assert.equal(events.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('codex: increases of the cumulative total, cached input and reasoning split out', async () => {
  const { events } = await codex.read(env, range);
  assert.equal(events.length, 2, 'a repeated event adds nothing');
  assert.deepEqual(events[0].tokens, { input: 7000, output: 90, cacheWrite: 0, cacheRead: 13000, reasoning: 10 });
  assert.deepEqual(events[1].tokens, { input: 5000, output: 200, cacheWrite: 0, cacheRead: 20000, reasoning: 0 });
  // the events add up to the session's final total_tokens exactly
  assert.equal(events.reduce((s, e) => s + sum(e.tokens), 0), 45000 + 300);
  assert.equal(events[0].model, 'gpt-5.5');
  assert.equal(events[0].session, 'cx-1');
  for (const e of events) assert.deepEqual(Object.keys(e).sort(), FIELDS);
});

test('codex: a total that goes down starts over instead of going negative', () => {
  const line = (t, total) => JSON.stringify({ timestamp: t, type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: total, output_tokens: 0 } } } });
  const text = [line('2026-03-01T00:00:00Z', 100), line('2026-03-01T00:01:00Z', 30)].join('\n');
  const events = codex.scan(text, 'rollout-x.jsonl', range);
  assert.deepEqual(events.map((e) => e.tokens.input), [100, 30]);
});

test('gemini: jsonl with $set patches and the older json, cached inside input', async () => {
  const { events } = await gemini.read(env, range);
  const byModel = Object.fromEntries(events.map((e) => [e.model, e]));
  assert.deepEqual(byModel['gemini-2.5-pro'].tokens, { input: 605, output: 50, cacheWrite: 0, cacheRead: 400, reasoning: 20 });
  assert.equal(sum(byModel['gemini-2.5-pro'].tokens), 1075);
  assert.equal(byModel['gemini-2.5-pro'].session, 'gm-1');
  assert.equal(sum(byModel['gemini-2.5-flash'].tokens), 330);
  for (const e of events) assert.deepEqual(Object.keys(e).sort(), FIELDS);
});

test('gemini: a session counts as history only when Gemini answered', () => {
  const d = gemini.detect(env, { start: 0, end: Date.now() });
  assert.equal(d.sessions, 2);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-gemini-'));
  try {
    const chats = path.join(tmp, '.gemini', 'tmp', 'p', 'chats');
    fs.mkdirSync(chats, { recursive: true });
    fs.writeFileSync(path.join(chats, 'session-2026-03-01T10-00-x.jsonl'), '{"sessionId":"s"}\n{"id":"1","type":"user","content":"<prompt>"}\n');
    const none = gemini.detect({ home: tmp, platform: 'darwin', vars: {} }, { start: 0, end: Date.now() });
    assert.equal(none.installed, true);
    assert.equal(none.sessions, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── Antigravity: a conversation database built the way the app writes one ──

const varint = (n) => {
  const out = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n) b |= 128;
    out.push(b);
  } while (n);
  return out;
};
const field = (f, value) =>
  typeof value === 'number'
    ? Buffer.from([...varint(f * 8), ...varint(value)])
    : Buffer.concat([Buffer.from([...varint(f * 8 + 2), ...varint(Buffer.byteLength(value))]), Buffer.from(value)]);
const msg = (...parts) => Buffer.concat(parts);

function generation({ model, input, output, thinking, cacheRead = 0, step }) {
  const usage = msg(field(1, 1525), field(2, input), field(3, output), ...(cacheRead ? [field(5, cacheRead)] : []), field(6, 24), field(7, 'msg-id'), field(9, thinking), field(10, output - thinking));
  const pair = (k, v) => field(20, msg(field(1, k), field(2, v)));
  const call = msg(field(3, 1525), field(4, usage), field(19, model), pair('cascade_id', 'c-1'), pair('last_step_index', String(step)));
  return msg(field(2, 'xx'), field(4, 'f0643aed'), field(1, call));
}
const stepMeta = (secs) => msg(field(1, msg(field(1, secs))));

async function antigravityHome() {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    return null;
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-agy-'));
  const dir = path.join(home, '.gemini', 'antigravity', 'conversations');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, '3ca2e564.db'));
  db.exec('CREATE TABLE steps (idx integer, step_type integer, metadata blob); CREATE TABLE gen_metadata (idx integer PRIMARY KEY, data blob, size integer)');
  const t0 = Math.floor(Date.UTC(2026, 10, 29, 15, 40, 8) / 1000);
  for (let i = 0; i < 4; i++) db.prepare('INSERT INTO steps VALUES (?, 15, ?)').run(i, stepMeta(t0 + i * 3));
  db.prepare('INSERT INTO gen_metadata VALUES (0, ?, 0)').run(generation({ model: 'gemini-4-hydrogen', input: 15167, output: 158, thinking: 110, step: 0 }));
  db.prepare('INSERT INTO gen_metadata VALUES (1, ?, 0)').run(generation({ model: 'gemini-4-hydrogen', input: 2977, output: 135, thinking: 84, cacheRead: 13118, step: 2 }));
  db.close();
  return home;
}

test('antigravity: model calls from gen_metadata, dated by their step, thinking split out', async (t) => {
  const home = await antigravityHome();
  if (!home) return t.skip('this Node has no node:sqlite');
  try {
    const { events } = await antigravity.read({ home, platform: 'darwin', vars: {} }, range);
    assert.equal(events.length, 2);
    assert.deepEqual(events[0].tokens, { input: 15167, output: 48, cacheWrite: 0, cacheRead: 0, reasoning: 110 });
    assert.deepEqual(events[1].tokens, { input: 2977, output: 51, cacheWrite: 0, cacheRead: 13118, reasoning: 84 });
    assert.equal(events[0].t, Date.UTC(2026, 10, 29, 15, 40, 8));
    assert.equal(events[1].t, Date.UTC(2026, 10, 29, 15, 40, 14));
    assert.equal(events[0].model, 'gemini-4-hydrogen');
    assert.equal(events[0].session, '3ca2e564');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('protobuf: nested messages, varints and strings', () => {
  const m = decode(msg(field(1, 300), field(2, msg(field(3, 'hi'), field(4, 7)))));
  assert.equal(int(m, 1), 300);
  assert.equal(str(sub(m, 2), 3), 'hi');
  assert.equal(int(sub(m, 2), 4), 7);
  assert.equal(decode(Buffer.from([0x0a, 0x05, 0x01])), null, 'a truncated field is not a message');
});

test('cursor: the dashboard csv, cache writes from the two input columns', () => {
  const text = fs.readFileSync(path.join(HERE, 'fixtures', 'wrapped', 'cursor', 'usage-events.csv'), 'utf8');
  const events = cursor.parseCsv(`\uFEFF${text}`, range);
  assert.equal(events.length, 2, 'the errored row has no tokens');
  assert.deepEqual(events[0].tokens, { input: 1000, output: 500, cacheWrite: 200, cacheRead: 30000, reasoning: 0 });
  assert.equal(sum(events[0].tokens), 31700);
  // the CSV has no sessions: 10 minutes apart is one session
  assert.equal(events[0].session, events[1].session);
  assert.equal(cursor.parseCsv('name,email\na,b\n', range), null);
});

test('cursor: the unified billing-items export, tokens from its Usage JSON, empty and last year’s rows left out', () => {
  const text = fs.readFileSync(path.join(HERE, 'fixtures', 'wrapped', 'cursor', 'unified-usage.csv'), 'utf8');
  const events = cursor.parseCsv(`\uFEFF${text}`, range);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0].tokens, { input: 1000, output: 500, cacheWrite: 200, cacheRead: 30000, reasoning: 0 });
  assert.equal(events[1].model, 'grok-bot-cua');
  assert.equal(events[0].session, events[1].session);
});

test('cursor: the export links cover the period 31 days at a time, newest first, whole UTC days, for the person only', () => {
  const year = { start: new Date(2026, 0, 1).getTime(), end: new Date(2026, 11, 6, 23, 59, 59, 999).getTime() };
  const windows = cursor.exportWindows(year);
  const DAY = 86400000;
  assert.ok(windows.length >= 11 && windows.length <= 12);
  for (const [i, w] of windows.entries()) {
    const url = new URL(w.url);
    assert.equal(`${url.origin}${url.pathname}`, 'https://grok.com/dashboard/api/dashboard/v2/export-billing-items-csv');
    assert.equal(url.searchParams.get('scope'), 'user');
    assert.match(url.searchParams.get('startTime'), /T00:00:00\.000Z$/);
    assert.match(url.searchParams.get('endTime'), /T00:00:00\.000Z$/);
    assert.equal(Date.parse(url.searchParams.get('startTime')), w.from);
    assert.equal(Date.parse(url.searchParams.get('endTime')), w.to);
    assert.ok(w.to - w.from > 0 && w.to - w.from <= 31 * DAY, 'grok.com refuses more than 31 days');
    if (i > 0) assert.equal(w.to, windows[i - 1].from, 'no gap and no overlap');
  }
  assert.ok(windows[0].to >= year.end && windows[0].to - year.end < DAY);
  assert.ok(windows.at(-1).from <= year.start && year.start - windows.at(-1).from < DAY);
});

test('cursor: the exports put together count each call once and run sessions across files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-cursor-'));
  try {
    const [header] = fs.readFileSync(path.join(HERE, 'fixtures', 'wrapped', 'cursor', 'unified-usage.csv'), 'utf8').split('\n');
    const usage = '"{""cached-prompt-text-tokens"":""100"",""completion-text-tokens"":""10"",""prompt-text-tokens"":""1""}"';
    const row = (id, time) => `${id},${time},grok-bot,usage,included,user,user_test,${usage},USD,0,grok-bot-default,`;
    // two stretches meeting at midnight, a call on each side 10 minutes apart; the second file downloaded twice
    fs.writeFileSync(path.join(dir, 'a.csv'), [header, row('a1', '2026-11-05T23:55:00.000Z')].join('\n'));
    fs.writeFileSync(path.join(dir, 'b.csv'), [header, row('b1', '2026-11-06T00:05:00.000Z'), row('b2', '2026-11-20T09:00:00.000Z')].join('\n'));
    fs.copyFileSync(path.join(dir, 'b.csv'), path.join(dir, 'b (1).csv'));
    const year = { start: Date.parse('2026-01-01T00:00:00Z'), end: Date.parse('2026-12-31T23:59:59Z') };
    const events = cursor.readCsvFiles(['a.csv', 'b.csv', 'b (1).csv'].map((f) => path.join(dir, f)), year);
    assert.equal(events.length, 3);
    assert.equal(events[0].session, events[1].session);
    assert.notEqual(events[1].session, events[2].session);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cursor: a unified export over a whole year counts every month', () => {
  const [header] = fs.readFileSync(path.join(HERE, 'fixtures', 'wrapped', 'cursor', 'unified-usage.csv'), 'utf8').split('\n');
  const usage = '"{""cache-write-text-tokens"":""0"",""cached-prompt-text-tokens"":""100"",""completion-text-tokens"":""10"",""prompt-text-tokens"":""1""}"';
  const rows = Array.from({ length: 12 }, (_, m) => `id-${m},2026-${String(m + 1).padStart(2, '0')}-03T09:00:00.000Z,grok-bot,usage,included,user,user_test,${usage},USD,0,grok-bot-default,`);
  const year = { start: Date.parse('2026-01-01T00:00:00Z'), end: Date.parse('2026-12-31T23:59:59Z') };
  const events = cursor.parseCsv([header, ...rows].join('\n'), year);
  assert.equal(events.length, 12);
  assert.deepEqual(events.map((e) => new Date(e.t).getUTCMonth()), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(new Set(events.map((e) => e.session)).size, 12);
});

test('cursor: a gap of more than 30 minutes starts a new session', () => {
  const e = (t) => ({ t, session: '' });
  const out = cursor.sessionize([e(0), e(29 * 60000), e(29 * 60000 + 31 * 60000)]);
  assert.deepEqual(out.map((x) => x.session), ['cursor-1', 'cursor-1', 'cursor-2']);
});

test('cursor: only a plain JWT becomes the dashboard cookie', () => {
  const jwt = (payload) => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;
  assert.equal(cursor.jwtUser(jwt({ sub: 'auth0|user_01ABC' })), 'user_01ABC');
  assert.equal(cursor.jwtUser('v1:ab:Zm9vYmFy'), null, 'an encrypted token is not used');
});

test('cursor: the automatic route sends the cookie and parses the export', async () => {
  const text = fs.readFileSync(path.join(HERE, 'fixtures', 'wrapped', 'cursor', 'usage-events.csv'), 'utf8');
  let seen;
  const fake = async (url, init) => {
    seen = { url, cookie: init.headers.Cookie };
    return { ok: true, text: async () => text };
  };
  const events = await cursor.fetchUsage({ token: 'a.b.c', userId: 'user_1' }, range, fake);
  assert.equal(events.length, 2);
  assert.match(seen.url, /^https:\/\/cursor\.com\/api\/dashboard\/export-usage-events-csv\?/);
  assert.equal(seen.cookie, `WorkosCursorSessionToken=${encodeURIComponent('user_1::a.b.c')}`);
});

test('cursor: the unified export in Downloads is picked up too', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-dl-'));
  try {
    const dl = path.join(home, 'Downloads');
    fs.mkdirSync(dl);
    const since = Date.now() - 1000;
    setTimeout(() => fs.copyFileSync(path.join(HERE, 'fixtures', 'wrapped', 'cursor', 'unified-usage.csv'), path.join(dl, 'personal-unified-usage-2026-12-05.csv')), 100);
    const found = await cursor.watchDownloads({ home, platform: 'darwin', vars: {} }, since, { timeoutMs: 8000 });
    assert.equal(path.basename(found), 'personal-unified-usage-2026-12-05.csv');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('cursor: a new usage csv in Downloads is picked up, any other csv is not', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-dl-'));
  try {
    const dl = path.join(home, 'Downloads');
    fs.mkdirSync(dl);
    const since = Date.now() - 1000;
    setTimeout(() => fs.writeFileSync(path.join(dl, 'contacts.csv'), 'name,email\n'), 100);
    setTimeout(() => fs.copyFileSync(path.join(HERE, 'fixtures', 'wrapped', 'cursor', 'usage-events.csv'), path.join(dl, 'usage-events-2026.csv')), 300);
    const others = [];
    const found = await cursor.watchDownloads({ home, platform: 'darwin', vars: {} }, since, { timeoutMs: 8000, onOther: (n) => others.push(n) });
    assert.equal(path.basename(found), 'usage-events-2026.csv');
    assert.deepEqual(others, ['contacts.csv'], 'a csv that is not the export is named once');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// ── subagents and the words of the person's prompts (fixtures/wrapped/words-home) ──

const wordsEnv = { home: path.join(HERE, 'fixtures', 'wrapped', 'words-home'), platform: 'darwin', vars: {} };
const subagentsEnv = { home: path.join(HERE, 'fixtures', 'wrapped', 'subagents-home'), platform: 'darwin', vars: {} };
const LAUNCHES = { Explore: 2, 'agentmash-crew:snag-debugger': 2, 'agentmash-crew:gavel-reviewer': 1, 'general-purpose': 1, 'snag-debugger': 1 };
const countsOf = (list) => list.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});

test('claude: subagent launches by type, a streamed second block, the old Task name, no type as general-purpose, each call id once', async () => {
  for (const workers of [undefined, 2]) {
    const { launches, events } = await claude.read(subagentsEnv, range, () => {}, { workers });
    // toolu_a1 is in the resumed copy too; the attachment's "Agent", the Bash call and last year's launch are not this year's launches
    assert.deepEqual(countsOf(launches), LAUNCHES, `workers: ${workers}`);
    for (const e of events) assert.deepEqual(Object.keys(e).sort(), FIELDS);
  }
});

test('claude: a launch leaves only its type, never the prompt or the description', () => {
  const line = JSON.stringify({ type: 'assistant', sessionId: 's', timestamp: '2026-03-01T10:00:00.000Z', requestId: 'r', message: { id: 'm', model: 'claude-opus-5-5', usage: { input_tokens: 1 }, content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'SECRET-DESC', prompt: 'SECRET-PROMPT', subagent_type: 'Explore' } }] } });
  const launches = [];
  claude.scan(Buffer.from(line + '\n'), new Set(), range, [], launches);
  assert.deepEqual(launches, [{ id: 't1', type: 'Explore' }]);
  assert.ok(!JSON.stringify(launches).includes('SECRET'));
  // out of the period: not a launch of this year
  const old = [];
  claude.scan(Buffer.from(line.replace('2026-03-01', '2025-03-01')), new Set(), range, [], old);
  assert.deepEqual(old, []);
  assert.deepEqual(claude.launchTypes([{ id: 'a', type: 'X' }, { id: 'a', type: 'X' }, { id: 'b', type: 'Y' }]), ['X', 'Y']);
});

test('words: lowercase, letters and apostrophes, English and Russian stopwords, code and paths left out', () => {
  assert.deepEqual(wordsOf("Please DON'T touch the build, it's fine"), ['please', 'touch', 'build', 'fine']);
  assert.deepEqual(wordsOf('Пожалуйста, исправь это и всё'), ['пожалуйста', 'исправь']);
  assert.deepEqual(wordsOf('see /Users/me/src/index.ts, fix_this x 42 user@host.com and http://a.b'), ['see']);
  assert.deepEqual(wordsOf('auto-format `npm test` then:\n```\nconst please = 1\n```\n'), ['auto', 'format']);
  assert.deepEqual(wordsOf('‘quoted’ rock’n’roll'), ['quoted', "rock'n'roll"]);
});

test('words: phrases are whole prompts of one to four words, normalized, or nothing', () => {
  assert.equal(phraseOf('  Redo   it!! '), 'redo it');
  assert.equal(phraseOf('nah, I hate it.'), 'nah, i hate it');
  assert.equal(phraseOf('make it\npretty'), 'make it pretty');
  assert.equal(phraseOf('one two three four five'), null);
  assert.equal(phraseOf('see src/index.ts'), null);
  assert.equal(phraseOf('42'), null);
  assert.equal(phraseOf('?!'), null);
});

test('words: the counter keeps the top word, three phrases said twice or more, and the number of prompts', () => {
  const c = createWordCounter();
  for (const p of ['redo it', 'Redo it!', 'redo it', 'please', 'Please.', 'please fix it', 'make it pretty', 'make it pretty', 'ship it', 'ship it', 'once only']) c.add(p);
  const r = c.result();
  assert.deepEqual(r.top, { word: 'please', count: 3 });
  assert.equal(r.prompts, 11);
  // a tie goes to the phrase first in the alphabet; three at most
  assert.deepEqual(r.phrases, [{ text: 'redo it', count: 3 }, { text: 'make it pretty', count: 2 }, { text: 'please', count: 2 }]);
  assert.deepEqual(Object.keys(r).sort(), ['phrases', 'prompts', 'top']);
  assert.equal(createWordCounter().result(), null, 'nothing counted, no words');
});

test('words: an answer picked from what the agent offered is a message, not words', () => {
  for (const s of ['continue', 'Continue.', 'Try again', 'try again!', 'ok', 'да', 'Да, выпускай', 'да выпускай', 'Yes, merge it', 'давай', '1', '2.', 'option 2', 'вариант 3']) {
    assert.ok(isPick(s), s);
  }
  for (const s of ['no, use tabs', 'нет, сначала тесты', 'да, но сначала проверь тесты и логи', 'continue the refactor in the api', 'fix the build', 'yesterday it broke', '']) {
    assert.ok(!isPick(s), s);
  }
  const c = createWordCounter();
  for (const p of ['continue', 'continue', 'continue', 'try again', 'try again', 'да, выпускай', 'да, выпускай', '1', 'fix the deploy', 'fix the deploy']) c.add(p);
  const r = c.result();
  assert.equal(r.prompts, 10, 'each was sent');
  assert.deepEqual(r.top, { word: 'deploy', count: 2 });
  assert.deepEqual(r.phrases, [{ text: 'fix the deploy', count: 2 }]);
});

test('words: a prompt past 2,000 characters of prose was pasted, so its words are not counted', () => {
  const c = createWordCounter();
  c.add(`${'one '.repeat(600)}`);
  c.add('ship the fix');
  c.add(`ship it\n\`\`\`\n${'const one = 1;\n'.repeat(300)}\`\`\``);
  const r = c.result();
  assert.equal(r.prompts, 3);
  assert.deepEqual(r.top, { word: 'ship', count: 2 }, 'code does not count toward the length');
});

test("words: what is not the person's typing is left out", () => {
  const u = (content, extra = {}) => ({ type: 'user', timestamp: '2026-03-01T10:00:00.000Z', uuid: 'u', message: { role: 'user', content }, ...extra });
  assert.equal(claudePromptText(u('fix the build', { origin: { kind: 'human' } })), 'fix the build');
  assert.equal(claudePromptText(u('fix the build')), 'fix the build', 'older lines have no origin');
  assert.equal(claudePromptText(u([{ type: 'text', text: '[Image #2] look' }, { type: 'image' }])), 'look');
  assert.equal(claudePromptText(u('<system-reminder>a reminder</system-reminder>\nfix it')), 'fix it');
  assert.equal(claudePromptText(u('fix the build', { turnOrigin: 'human' })), 'fix the build');
  // the desktop app's paste, like code, is not typed
  assert.equal(claudePromptText(u('<pasted_content id="d112">\none one one\n</pasted_content id="d112">\nwhat is this')), 'what is this');
  assert.equal(claudePromptText(u('<pasted_content id="d1">only a paste</pasted_content id="d1">')), null);
  const out = [
    u('x', { isMeta: true }),
    u('x', { isSidechain: true }),
    u('x', { isCompactSummary: true }),
    u('x', { isVisibleInTranscriptOnly: true }),
    u('x', { toolUseResult: { status: 'completed' } }),
    u([{ type: 'tool_result', tool_use_id: 't', content: 'x' }]),
    u('x', { origin: { kind: 'task-notification' } }),
    u('x', { origin: { kind: 'peer', from: 'a' } }),
    u('x', { promptSource: 'system' }),
    // the app's text: a brief or a report another session wrote, an automatic continuation
    u('x', { turnOrigin: 'host_synthetic', origin: { kind: 'human' } }),
    u('x', { turnOrigin: 'sdk' }),
    u('x', { turnOrigin: 'auto_continuation' }),
    u('<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>'),
    u('<local-command-stdout>x</local-command-stdout>'),
    u('<bash-input>ls</bash-input>', { origin: { kind: 'human' } }),
    u('<task-notification>\n<status>done</status>\n</task-notification>'),
    u('<system-reminder>only a reminder</system-reminder>'),
    u('Caveat: The messages below were generated by the user while running local commands.'),
    u('[Request interrupted by user]'),
    u([{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
    u('This session is being continued from a previous conversation that ran out of context.'),
    u('   '),
    { ...u('x'), type: 'assistant' },
  ];
  for (const o of out) assert.equal(claudePromptText(o), null, JSON.stringify(o));
  assert.equal(typedText('# AGENTS.md instructions for /x\n\n<INSTRUCTIONS>\nhi\n</INSTRUCTIONS>'), null);
  assert.equal(typedText('<environment_context>\n<cwd>/x</cwd>\n</environment_context>'), null);
});

test("words: claude and codex prompts in the period, each resumed copy once, through one thread or two workers", async () => {
  const expected = {
    top: { word: 'please', count: 5 },
    phrases: [{ text: 'redo it', count: 4 }, { text: 'make it pretty', count: 2 }, { text: 'please', count: 2 }],
    prompts: 14,
  };
  for (const workers of [undefined, 2]) {
    const counter = createWordCounter();
    await claude.read(wordsEnv, range, () => {}, { prompts: counter.add, workers });
    await codex.read(wordsEnv, range, () => {}, { prompts: counter.add });
    assert.deepEqual(counter.result(), expected, `workers: ${workers}`);
  }
});

test('words: without a yes no prompt is read, and the usage is the same either way', async () => {
  const seen = [];
  const without = await claude.read(wordsEnv, range);
  const withWords = await claude.read(wordsEnv, range, () => {}, { prompts: (t) => seen.push(t) });
  assert.deepEqual(withWords.events, without.events);
  assert.ok(seen.length > 0);
  const cx = await codex.read(wordsEnv, range);
  assert.equal(cx.events.length, 4);
});

test('words: prompts are found by place and uuid, and a line that changed since is not counted', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-words-'));
  try {
    const file = path.join(tmp, 's.jsonl');
    const line = (uuid, text) => JSON.stringify({ type: 'user', origin: { kind: 'human' }, uuid, timestamp: '2026-03-01T10:00:00.000Z', message: { role: 'user', content: text } });
    const tool = JSON.stringify({ type: 'user', uuid: 't', timestamp: '2026-03-01T10:00:00.000Z', message: { role: 'user', content: [{ tool_use_id: 'x', type: 'tool_result', content: 'please' }] } });
    fs.writeFileSync(file, [line('a', 'please'), tool, line('b', 'thanks'), line('a', 'please'), '{"type":"user","cut'].join('\n'));
    const found = scanClaudePrompts(fs.readFileSync(file), range).map((p) => ({ path: file, ...p }));
    assert.deepEqual(found.map((p) => p.uuid), ['a', 'b', 'a']);
    const texts = [];
    countClaudePrompts(found, (t) => texts.push(t));
    assert.deepEqual(texts, ['please', 'thanks']);
    // the file rewritten under the same name: the uuid at that place no longer matches
    fs.writeFileSync(file, [line('z', 'please'), tool, line('y', 'thanks')].join('\n'));
    const again = [];
    countClaudePrompts(found, (t) => again.push(t));
    assert.deepEqual(again, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
