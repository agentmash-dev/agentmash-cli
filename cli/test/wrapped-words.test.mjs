// `npx agentmash wrapped`'s two v2 additions to the flow: the question on
// counting the words of the person's prompts (--words, --no-words, no by
// default), with what the count reads end to end from a synthetic home
// (fixtures/wrapped/words/home: every kind of user line that is not the
// person's typing carries a decoy word), and the person's agentmash numbers
// from GET /api/v1/wrapped, against a local server. The word rules themselves
// are tested beside the readers (wrapped-sources.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ask, wantWords, agentmashStats, statsOf, readSignIn, WORDS_QUESTION } from '../wrapped/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'agentmash.mjs');
const WORDS_HOME = path.join(HERE, 'fixtures', 'wrapped', 'words', 'home');
// ends the process with 97 at its first network call (see the file)
const NO_NETWORK = pathToFileURL(path.join(HERE, 'fixtures', 'no-network.mjs')).href;
// the flow's year: today's, on this machine's clock
const YEAR = new Date().getFullYear();
const TOKEN = `amu_${'T'.repeat(43)}`;

// what the person typed in the fixture, counted by hand: 9 Claude Code prompts (the resumed copy once) and 3 Codex ones
const EXPECTED = {
  top: { word: 'ship', count: 5 },
  phrases: [
    { text: 'ship it', count: 4 },
    { text: 'looks good', count: 2 },
  ],
  prompts: 12,
};
// in the fixture but never in what leaves the counter: decoys in lines that are not the person's, words not on top, phrases said once
const NEVER_OUT = ['zebra', 'пожалуйста', 'исправь', 'тесты', 'try again please', 'ship the fix please'];

const tmp = (prefix = 'wrapped-words-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

/** A machine signed in to `url`: AGENTMASH_HOME with .agentmash/user.json, as `npx agentmash login` leaves it. */
function signedInHome(url) {
  const dir = tmp('wrapped-signin-');
  fs.mkdirSync(path.join(dir, '.agentmash'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.agentmash', 'user.json'), JSON.stringify({ url: `${url}/`, token: TOKEN, login: 'me' }));
  return dir;
}

/** The CLI as a script runs it (no terminal), asynchronously so a mock server in this process can answer it. */
function run(args, { home = WORDS_HOME, agentmashHome = tmp('wrapped-am-'), env = {}, offline = false } = {}) {
  const e = { ...process.env };
  for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'AGENTMASH_DISABLE', 'NODE_OPTIONS']) delete e[k];
  Object.assign(e, { HOME: home, USERPROFILE: home, NO_COLOR: '1', AGENTMASH_HOME: agentmashHome, AGENTMASH_TELEMETRY: '0' }, env);
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...(offline ? ['--import', NO_NETWORK] : []), BIN, 'wrapped', ...args], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.end();
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out, err, ms: Date.now() - started }));
  });
}

/** A local server that records every request and answers with `handler`. */
async function mock(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}
const answer = (status, body, headers = {}) => (req, res) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const GOOD = { year: YEAR, collisions: 12, chatMentions: 3 };

// ── the question ────────────────────────────────────────────────────────────

/** A terminal's stdin, for ask(): records raw mode and pause, and takes keys from the test. */
function fakeStdin() {
  const s = new EventEmitter();
  s.raw = [];
  s.paused = true;
  s.setRawMode = (on) => (s.raw.push(on), s);
  s.resume = () => ((s.paused = false), s);
  s.pause = () => ((s.paused = true), s);
  s.setEncoding = () => s;
  return s;
}
const plain = { dim: (s) => s, bold: (s) => s, green: (s) => s, yellow: (s) => s };
function fakeIo({ auto = false } = {}) {
  const written = [];
  const io = { out: { write: (s) => written.push(s) }, c: plain, auto, left: 0, leave: () => io.left++, stdin: fakeStdin(), text: () => written.join('') };
  return io;
}
const CLAUDE = { source: { id: 'claude-code' } };
const CODEX = { source: { id: 'codex' } };
const GEMINI = { source: { id: 'gemini' } };

test('the question: its copy, lowercase and without an em dash', () => {
  assert.equal(WORDS_QUESTION, 'count the words you typed to your agents? it stays on this machine. only your top word and three phrases go into the story');
  assert.equal(WORDS_QUESTION, WORDS_QUESTION.toLowerCase());
  assert.ok(!/[—–]/.test(WORDS_QUESTION));
});

test('the question: --words and --no-words answer it without a word; with no agent whose prompts can be read it is never asked', async () => {
  for (const [words, chosen, expected] of [
    [true, [CLAUDE], true],
    [true, [GEMINI, CODEX], true],
    [false, [CLAUDE, CODEX], false],
    [true, [GEMINI], false],
    [null, [GEMINI], false],
    [null, [], false],
  ]) {
    const io = fakeIo();
    assert.equal(await wantWords({ words }, io, chosen), expected, `${words} ${chosen.map((f) => f.source.id)}`);
    assert.equal(io.text(), '', 'nothing said');
    assert.deepEqual(io.stdin.raw, [], 'the terminal untouched');
  }
});

test('the question: under --yes, or without a terminal, the answer is no, said on the line', async () => {
  const io = fakeIo({ auto: true });
  assert.equal(await wantWords({ words: null }, io, [CLAUDE]), false);
  assert.equal(io.text(), `  ${WORDS_QUESTION} [y/N] no\n`);
  assert.deepEqual(io.stdin.raw, [], 'no keypress waited for');
});

test('the question: one keypress, y or n in either case, Enter for no, other keys ignored, the terminal given back', async () => {
  for (const [keys, expected] of [
    ['y', true],
    ['Y', true],
    ['n', false],
    ['N', false],
    ['\r', false],
    ['\n', false],
    ['xq y', true],
    ['zn', false],
  ]) {
    const io = fakeIo();
    const answer = wantWords({ words: null }, io, [CLAUDE, CODEX]);
    assert.equal(io.text(), `  ${WORDS_QUESTION} [y/N] `, 'asked, waiting');
    io.stdin.emit('data', keys);
    assert.equal(await answer, expected, JSON.stringify(keys));
    assert.equal(io.text(), `  ${WORDS_QUESTION} [y/N] ${expected ? 'yes' : 'no'}\n`);
    assert.deepEqual(io.stdin.raw, [true, false], 'raw mode on for the key, then off');
    assert.equal(io.stdin.paused, true);
    assert.equal(io.stdin.listenerCount('data'), 0);
  }
});

test('the question: a key that answers nothing waits for one that does, and Ctrl+C leaves', async () => {
  const io = fakeIo();
  let settled = false;
  const answer = ask(io, WORDS_QUESTION, false, '[y/N]').then((v) => ((settled = true), v));
  io.stdin.emit('data', 'q');
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false, 'q is no answer');
  io.stdin.emit('data', '\u0003');
  assert.equal(io.left, 1, 'Ctrl+C leaves');
  io.stdin.emit('data', 'y');
  assert.equal(await answer, true);
});

test('flags end to end: --yes alone says no on the line, --words counts without asking, --no-words neither asks nor counts', async () => {
  const no = await run(['--yes', '--json', '--since', '2026-01-01'], { offline: true });
  assert.equal(no.code, 0, no.err);
  assert.match(no.err, /count the words you typed to your agents\? it stays on this machine\. only your top word and three phrases go into the story \[y\/N\] no\n/);
  assert.equal(JSON.parse(no.out).words, null);

  const yes = await run(['--yes', '--json', '--since', '2026-01-01', '--words'], { offline: true });
  assert.equal(yes.code, 0, yes.err);
  assert.doesNotMatch(yes.err, /count the words/);
  assert.deepEqual(JSON.parse(yes.out).words, EXPECTED);

  const skip = await run(['--yes', '--json', '--since', '2026-01-01', '--no-words'], { offline: true });
  assert.equal(skip.code, 0, skip.err);
  assert.doesNotMatch(skip.err, /count the words/);
  assert.equal(JSON.parse(skip.out).words, null);

  // the last one given wins
  const last = await run(['--yes', '--json', '--since', '2026-01-01', '--no-words', '--words'], { offline: true });
  assert.deepEqual(JSON.parse(last.out).words, EXPECTED);
});

test("words end to end: only what the person typed counts, each prompt once, and only the counts reach the story; nothing is printed", async () => {
  const out = tmp('wrapped-words-out-');
  try {
    const r = await run(['--yes', '--no-open', '--words', '--since', '2026-01-01', '--out', out], { offline: true });
    assert.equal(r.code, 0, r.out + r.err);
    const data = JSON.parse(fs.readFileSync(path.join(out, 'data.json'), 'utf8'));
    // a leak of any line that is not the person's typing changes the count of prompts, and a decoy would be the top word
    assert.deepEqual(data.words, EXPECTED);
    assert.deepEqual(Object.keys(data.words).sort(), ['phrases', 'prompts', 'top']);
    const said = r.out + r.err;
    for (const w of ['ship', 'looks good', ...NEVER_OUT]) assert.ok(!said.includes(w), `the terminal never shows "${w}"`);
    const files = fs.readFileSync(path.join(out, 'data.json'), 'utf8') + fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    for (const w of NEVER_OUT) assert.ok(!files.includes(w), `the story never holds "${w}"`);
    assert.deepEqual(fs.readdirSync(out).sort(), ['data.json', 'index.html'], 'nothing else written');
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

// ── the person's agentmash numbers ──────────────────────────────────────────

test('agentmash numbers: one GET with the sign-in and nothing else, a line that says where from, the token never shown', async () => {
  const server = await mock(answer(200, GOOD));
  const out = tmp('wrapped-am-out-');
  try {
    const r = await run(['--yes', '--no-open', '--no-words', '--since', '2026-01-01', '--out', out], { agentmashHome: signedInHome(server.url) });
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(server.requests.length, 1, 'one request');
    const [req] = server.requests;
    assert.equal(req.method, 'GET');
    assert.equal(req.url, `/api/v1/wrapped?year=${YEAR}`);
    // the headers every CLI call to /api/v1 sends the machine's sign-in in (agentmash.mjs api())
    assert.equal(req.headers['x-agentmash-user'], TOKEN);
    assert.equal(req.headers['x-agentmash-room'], '');
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.body, '', 'nothing sent');
    assert.match(r.out, /\n {2}read your agentmash numbers from 127\.0\.0\.1:\d+\n/);
    const data = JSON.parse(fs.readFileSync(path.join(out, 'data.json'), 'utf8'));
    assert.deepEqual(data.agentmash, { collisions: 12, chatMentions: 3 });
    const all = r.out + r.err + fs.readFileSync(path.join(out, 'data.json'), 'utf8') + fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    assert.ok(!all.includes(TOKEN.slice(4)), 'the token is never printed or stored');
  } finally {
    await server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('agentmash numbers: a 401 or a server slower than 3 s leaves them out, says nothing, and the story is made', async () => {
  const refused = await mock(answer(401, { error: 'signed out', code: 'signed_out' }));
  try {
    const r = await run(['--yes', '--json', '--no-words', '--since', '2026-01-01'], { agentmashHome: signedInHome(refused.url) });
    assert.equal(r.code, 0, r.err);
    assert.equal(refused.requests.length, 1);
    assert.equal(JSON.parse(r.out).agentmash, null);
    assert.doesNotMatch(r.err, /agentmash numbers|401|signed/);
  } finally {
    await refused.close();
  }
  // a server that never answers: dropped at the timeout
  const silent = await mock(() => {});
  try {
    const r = await run(['--yes', '--json', '--no-words', '--since', '2026-01-01'], { agentmashHome: signedInHome(silent.url) });
    assert.equal(r.code, 0, r.err);
    assert.equal(silent.requests.length, 1);
    assert.equal(JSON.parse(r.out).agentmash, null);
    assert.doesNotMatch(r.err, /agentmash numbers|timeout|abort/i);
    assert.ok(r.ms < 8000, `took ${r.ms} ms`);
  } finally {
    await silent.close();
  }
});

test('agentmash numbers: signed out, or with AGENTMASH_DISABLE=1, no request is made at all', async () => {
  // signed out: the network is off limits, and the run still finishes (97 would mean it tried)
  const out = await run(['--yes', '--json', '--words', '--since', '2026-01-01'], { offline: true });
  assert.equal(out.code, 0, out.err);
  assert.equal(JSON.parse(out.out).agentmash, null);
  assert.doesNotMatch(out.err, /agentmash numbers/);
  const server = await mock(answer(200, GOOD));
  try {
    // the preload works: the same run signed in dies at its request
    const guarded = await run(['--yes', '--json', '--no-words', '--since', '2026-01-01'], { agentmashHome: signedInHome(server.url), offline: true });
    assert.equal(guarded.code, 97, 'the no-network preload must catch the request');
    // signed in, with agentmash switched off

    const off = await run(['--yes', '--json', '--no-words', '--since', '2026-01-01'], { agentmashHome: signedInHome(server.url), env: { AGENTMASH_DISABLE: '1' } });
    assert.equal(off.code, 0, off.err);
    assert.equal(server.requests.length, 0);
    assert.equal(JSON.parse(off.out).agentmash, null);
  } finally {
    await server.close();
  }
});

test('the client: only a 200 of the right shape for the year counts; any other status, a redirect, a slow or dead server is null', async () => {
  const signIn = (url) => ({ url, token: TOKEN });
  const cases = [
    [answer(200, GOOD), { collisions: 12, chatMentions: 3 }],
    [answer(200, { ...GOOD, collisions: 0, chatMentions: 0, extra: 'ignored' }), { collisions: 0, chatMentions: 0 }],
    [answer(401, { code: 'signed_out' }), null],
    [answer(403, { code: 'person_required' }), null],
    [answer(400, { code: 'invalid_request' }), null],
    [answer(500, 'oops'), null],
    [answer(204, ''), null],
    [answer(302, '', { location: '/api/v1/wrapped-elsewhere' }), null],
  ];
  for (const [handler, expected] of cases) {
    const server = await mock(handler);
    try {
      assert.deepEqual(await agentmashStats(signIn(server.url), YEAR, { timeoutMs: 1000 }), expected);
      assert.equal(server.requests.length, 1, 'a redirect is not followed');
    } finally {
      await server.close();
    }
  }
  // slower than the timeout
  const slow = await mock((req, res) => setTimeout(() => answer(200, GOOD)(req, res), 800));
  try {
    const started = Date.now();
    assert.equal(await agentmashStats(signIn(slow.url), YEAR, { timeoutMs: 150 }), null);
    assert.ok(Date.now() - started < 700, 'given up at the timeout');
  } finally {
    await slow.close();
  }
  // headers in time, the body too late
  const trickle = await mock((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"year":');
    setTimeout(() => res.end(`${YEAR},"collisions":1,"chatMentions":1}`), 800);
  });
  try {
    assert.equal(await agentmashStats(signIn(trickle.url), YEAR, { timeoutMs: 150 }), null);
  } finally {
    await trickle.close();
  }
  // nobody listening
  const gone = await mock(answer(200, GOOD));
  await gone.close();
  assert.equal(await agentmashStats(signIn(gone.url), YEAR, { timeoutMs: 500 }), null);
});

test('the client: a malformed body or a field of the wrong type is null', async () => {
  for (const body of ['not json', '{"year":', '', 'null', '[1,2]', '"12"']) {
    const server = await mock(answer(200, body));
    try {
      assert.equal(await agentmashStats({ url: server.url, token: TOKEN }, YEAR, { timeoutMs: 1000 }), null, body);
    } finally {
      await server.close();
    }
  }
  for (const body of [
    { ...GOOD, collisions: '12' },
    { ...GOOD, chatMentions: null },
    { ...GOOD, collisions: -1 },
    { ...GOOD, chatMentions: 1.5 },
    { ...GOOD, collisions: 2 ** 53 },
    { ...GOOD, collisions: true },
    { year: YEAR, collisions: 1 },
    { collisions: 1, chatMentions: 1 },
    { ...GOOD, year: String(YEAR) },
    { ...GOOD, year: YEAR - 1 },
  ]) {
    assert.equal(statsOf(body, YEAR), null, JSON.stringify(body));
  }
  assert.equal(statsOf(null, YEAR), null);
  assert.equal(statsOf([GOOD], YEAR), null);
  assert.deepEqual(statsOf(GOOD, YEAR), { collisions: 12, chatMentions: 3 });
});

test("the sign-in is read where the CLI keeps it, and a missing or broken one is signed out", () => {
  const before = process.env.AGENTMASH_HOME;
  const home = tmp('wrapped-signin-read-');
  try {
    process.env.AGENTMASH_HOME = home;
    assert.equal(readSignIn(), null, 'no file');
    fs.mkdirSync(path.join(home, '.agentmash'));
    const file = path.join(home, '.agentmash', 'user.json');
    for (const text of ['not json', '{}', '{"url":"https://agentmash.dev"}', '{"token":"amu_x"}', '{"url":"","token":"amu_x"}', '{"url":"https://agentmash.dev","token":7}']) {
      fs.writeFileSync(file, text);
      assert.equal(readSignIn(), null, text);
    }
    fs.writeFileSync(file, JSON.stringify({ url: 'https://agentmash.dev//', token: TOKEN, login: 'me' }));
    assert.deepEqual(readSignIn(), { url: 'https://agentmash.dev', token: TOKEN });
  } finally {
    if (before === undefined) delete process.env.AGENTMASH_HOME;
    else process.env.AGENTMASH_HOME = before;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
