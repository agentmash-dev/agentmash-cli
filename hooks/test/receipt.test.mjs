// The session receipt the Stop hook says: what agentmash counted for this
// session, from the impact API's session form, in one sentence and at most
// three short lines. What these pin: it speaks only when the count of settled
// warnings grew since the last receipt, and then says the whole session so
// far; it is silent on a pending warning, on no change, on an example answer,
// on a 401 or a 404, on a machine that is not signed in, and when the server
// is down, and never later than the hook's budget; it is asked with the
// person's sign-in as Authorization: Bearer and never with the room's key;
// and it counts events only, never time, tokens or money.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SLOWNESS, within } from './fixtures.mjs';
import { tempDir } from './tmp.mjs';
import { buildReceipt, noteTouched, readSessionCache, receiptSettled, writeSessionCache } from '../lib.mjs';

const HOOKS_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ROOM = 'mash_receipttestreceiptte';
const USER = 'amu_receipttestreceipttestreceipt';

const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AGENTMASH_') && k !== 'CLAUDE_PROJECT_DIR'));

let counter = 0;
const freshSession = () => `receipt-${process.pid}-${Date.now()}-${++counter}`;

/** A session that was warned before an edit, as pre_tool_use leaves it in the cache. */
function warned(sessionId, file = 'src/api/routes.ts') {
  const cache = readSessionCache(sessionId);
  cache.advised = { ...(cache.advised ?? {}), [file]: { at: Date.now(), asked: Date.now(), seen: ['alim'] } };
  writeSessionCache(sessionId, cache);
  return sessionId;
}

const warning = (level, p, outcome, other = { login: 'alim', tool: 'codex' }) => ({ level, path: p, outcome, at: new Date().toISOString(), other });

/** The impact API's session form, as contract.md gives it, with counts that add up the way the contract says. */
function sessionAnswer(sessionId, warnings, { source = 'live', routed = 0, claims = 0 } = {}) {
  const by = (o) => warnings.filter((w) => w.outcome === o).length;
  const levels = { active: 0, stale: 0, parallel: 0, recent: 0, nearby: 0 };
  for (const w of warnings) levels[w.level] += 1;
  return {
    form: 'session',
    session: { id: sessionId, room: 'rm_0123456789', tool: 'claude-code', surface: 'plugin:claude-code', started_at: new Date().toISOString(), ended_at: null },
    totals: { warnings: levels, steered: by('steered'), proceeded: by('proceeded'), proceeded_acknowledged: 0, pending: by('pending'), claims_made: claims, routed_around_claims: routed },
    warnings,
    generated_at: new Date().toISOString(),
    source,
  };
}

/** A stand-in server: `state.impact` is { status, body } for the impact route, `state.collisions` the /collisions body. */
async function startServer(state = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://localhost');
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers });
      const send = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/api/v1/lobby/impact') {
        const answer = state.impact ?? { status: 404, body: { error: 'not found', code: 'not_found' } };
        return setTimeout(() => send(answer.status, answer.body), state.delayMs ?? 0);
      }
      if (url.pathname === '/collisions') return send(200, state.collisions ?? { reconcile_mode: 'approve', collisions: [] });
      return send(200, { ok: true });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, state, close: () => new Promise((r) => server.close(r)) };
}

/** A home signed in to `url` (or to nothing). */
function home(url, { signedIn = true } = {}) {
  const dir = tempDir('agentmash-receipt-home-');
  if (signedIn) {
    fs.mkdirSync(path.join(dir, '.agentmash'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.agentmash', 'user.json'), JSON.stringify({ url, token: USER, login: 'carol' }));
  }
  return dir;
}

function runStop(sessionId, url, agentmashHome, { script = 'stop.mjs', args = [], input = null, env = {} } = {}) {
  const project = tempDir('agentmash-receipt-project-');
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const child = spawn(process.execPath, [path.join(HOOKS_DIR, script), ...args], {
      env: { ...baseEnv, AGENTMASH_HOME: agentmashHome, CLAUDE_PROJECT_DIR: project, AGENTMASH_URL: url, AGENTMASH_ROOM: ROOM, AGENTMASH_DEV: 'carol', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr, elapsed: Date.now() - start }));
    child.stdin.end(JSON.stringify(input ?? { session_id: sessionId, cwd: project, hook_event_name: 'Stop', stop_hook_active: false }));
  });
}

const said = (result) => (result.stdout ? JSON.parse(result.stdout).systemMessage : null);
const impactAsks = (server) => server.requests.filter((r) => r.path === '/api/v1/lobby/impact');

test('the receipt is one sentence and at most three short lines, counted events only', () => {
  const answer = sessionAnswer('s', [warning('parallel', 'src/api/routes.ts', 'steered'), warning('parallel', 'src/api/limits.ts', 'steered')]);
  assert.equal(
    buildReceipt(answer, { you: 'carol' }),
    [
      "agentmash this session: warned your agent twice about files alim's Codex was working on, and it steered away both times.",
      "- src/api/limits.ts: PARALLEL EDIT with alim's Codex, steered away",
      "- src/api/routes.ts: PARALLEL EDIT with alim's Codex, steered away",
    ].join('\n')
  );

  const mixed = sessionAnswer(
    's',
    [
      warning('recent', 'src/db.ts', 'proceeded', null),
      warning('active', 'src/a.ts', 'steered', { login: 'carol', tool: 'claude-code' }),
      warning('stale', 'src/b.ts', 'steered', { login: 'dana', tool: 'cursor' }),
      warning('nearby', 'src/c.ts', 'steered'),
      warning('parallel', 'src/d.ts', 'pending'),
    ],
    { routed: 1 }
  );
  const text = buildReceipt(mixed, { you: 'carol' });
  const lines = text.split('\n');
  assert.equal(lines[0], 'agentmash this session: warned your agent 4 times about files other agents were working on; it steered away 3 times and went ahead once, and other agents went around a file it claimed once.');
  assert.ok(lines.length <= 4, 'one sentence and three lines at most');
  assert.equal(lines[1], "- src/c.ts: NEARBY EDIT with alim's Codex, steered away", 'newest first');
  assert.equal(lines[3], '- and 2 more');
  assert.doesNotMatch(text, /src\/d\.ts/, 'a pending warning waits for a later receipt');
  assert.doesNotMatch(text, /token|minute|hour|saved|\$|money|time saved/i, 'never time, tokens or money');

  // your own other agent reads as yours, a private session's as nobody's
  const own = buildReceipt(sessionAnswer('s', [warning('active', 'src/a.ts', 'proceeded', { login: 'Carol', tool: 'codex' })]), { you: 'carol' });
  assert.equal(own.split('\n')[0], 'agentmash this session: warned your agent once about files your other Codex was working on, and it went ahead with the edit.');
  const priv = buildReceipt(sessionAnswer('s', [warning('recent', 'src/a.ts', 'steered', null)]));
  assert.match(priv, /^agentmash this session: warned your agent once about files other agents were working on, and it steered away from that file\.\n- src\/a\.ts: RECENT EDIT, steered away$/);

  assert.equal(buildReceipt(sessionAnswer('s', [warning('active', 'src/a.ts', 'pending')])), null, 'nothing settled, nothing to say');
  assert.equal(buildReceipt(null), null);
  assert.equal(receiptSettled(mixed), 4);
});

test('warned, then pending: silent; settled at a later turn: said once; no change: silent; more settled: the whole session again', async () => {
  const server = await startServer();
  const signed = home(server.url);
  const sessionId = warned(freshSession());
  try {
    server.state.impact = { status: 200, body: sessionAnswer(sessionId, [warning('parallel', 'src/api/routes.ts', 'pending')]) };
    const pending = await runStop(sessionId, server.url, signed);
    assert.deepEqual([pending.code, pending.stdout, pending.stderr], [0, '', '']);

    server.state.impact = { status: 200, body: sessionAnswer(sessionId, [warning('parallel', 'src/api/routes.ts', 'steered')]) };
    const settled = await runStop(sessionId, server.url, signed);
    assert.equal(settled.code, 0);
    assert.equal(said(settled), "agentmash this session: warned your agent once about files alim's Codex was working on, and it steered away from that file.\n- src/api/routes.ts: PARALLEL EDIT with alim's Codex, steered away");
    assert.equal(JSON.parse(settled.stdout).decision, undefined, 'a receipt never blocks the finish');

    const again = await runStop(sessionId, server.url, signed);
    assert.deepEqual([again.code, again.stdout], [0, ''], 'said once for the same count');

    server.state.impact = {
      status: 200,
      body: sessionAnswer(sessionId, [warning('parallel', 'src/api/routes.ts', 'steered'), warning('recent', 'src/api/limits.ts', 'proceeded')]),
    };
    const more = await runStop(sessionId, server.url, signed);
    assert.match(said(more), /^agentmash this session: warned your agent twice about files alim's Codex was working on; it steered away once and went ahead once\./);
    assert.equal(readSessionCache(sessionId).receipt_settled, 2);

    // asked as the person, by the session, and never with the room's key
    const ask = impactAsks(server)[0];
    assert.equal(ask.method, 'GET');
    assert.deepEqual(ask.query, { session: sessionId });
    assert.equal(ask.headers.authorization, `Bearer ${USER}`);
    assert.ok(!JSON.stringify(ask.headers).includes(ROOM), 'never the room key');
    assert.equal(server.requests.filter((r) => r.path === '/collisions').length, 0, 'a session that changed no file asks no overlap');
  } finally {
    await server.close();
  }
});

test('an example answer, a 401, a 404 and a machine that is not signed in are all silent, and nothing throws', async () => {
  const server = await startServer();
  const signed = home(server.url);
  try {
    const steered = (id) => sessionAnswer(id, [warning('active', 'src/a.ts', 'steered')]);
    for (const [name, answer] of [
      ['stub', (id) => ({ status: 200, body: { ...steered(id), source: 'stub' } })],
      ['401', () => ({ status: 401, body: { error: 'sign in on this machine', code: 'signed_out' } })],
      ['404', () => ({ status: 404, body: { error: 'no such session', code: 'session_not_found' } })],
      ['odd body', () => ({ status: 200, body: { form: 'space' } })],
    ]) {
      const sessionId = warned(freshSession());
      server.state.impact = answer(sessionId);
      const result = await runStop(sessionId, server.url, signed);
      assert.deepEqual([result.code, result.stdout, result.stderr], [0, '', ''], name);
    }

    const before = impactAsks(server).length;
    const sessionId = warned(freshSession());
    server.state.impact = { status: 200, body: steered(sessionId) };
    const unsigned = await runStop(sessionId, server.url, home(server.url, { signedIn: false }));
    assert.deepEqual([unsigned.code, unsigned.stdout, unsigned.stderr], [0, '', '']);
    assert.equal(impactAsks(server).length, before, 'no sign-in: nothing asked');

    const elsewhere = await runStop(warned(freshSession()), server.url, home('https://another.example'));
    assert.deepEqual([elsewhere.code, elsewhere.stdout], [0, '']);
    assert.equal(impactAsks(server).length, before, 'a sign-in for another server is not sent here');
  } finally {
    await server.close();
  }
});

test('a session that was neither warned nor changed a file asks nothing at all', async () => {
  const server = await startServer({ impact: { status: 200, body: sessionAnswer('x', [warning('active', 'src/a.ts', 'steered')]) } });
  try {
    const result = await runStop(freshSession(), server.url, home(server.url));
    assert.deepEqual([result.code, result.stdout, result.stderr], [0, '', '']);
    assert.deepEqual(server.requests, []);
  } finally {
    await server.close();
  }
});

test('a session that changed files gets its overlap and its receipt in one message, the overlap first', async () => {
  const sessionId = freshSession();
  noteTouched(sessionId, ['src/models/user.ts']);
  const server = await startServer({
    impact: { status: 200, body: sessionAnswer(sessionId, [warning('parallel', 'src/models/user.ts', 'proceeded')]) },
    collisions: {
      reconcile_mode: 'approve',
      window_minutes: 60,
      collisions: [
        {
          file_path: 'src/models/user.ts',
          key: 'src/models/user.ts|alim|carol',
          mine: { developer: 'carol', sessions: [sessionId], branch: 'feat/a', task_hint: null, change_summary: null, symbols: [], minutes_ago: 1 },
          theirs: [{ developer: 'alim', sessions: ['s-alim'], branch: 'feat/b', task_hint: null, change_summary: null, symbols: [], minutes_ago: 3 }],
          shared_symbols: [],
          same_branch: false,
        },
      ],
    },
  });
  try {
    const result = await runStop(sessionId, server.url, home(server.url));
    const text = said(result);
    assert.match(text, /^\[AgentMash: OVERLAP\] /);
    assert.match(text, /\n\nagentmash this session: warned your agent once about files alim's Codex was working on, and it went ahead with the edit\.\n- src\/models\/user\.ts: PARALLEL EDIT with alim's Codex, went ahead$/);
    assert.deepEqual(server.requests.map((r) => r.path).sort(), ['/api/v1/lobby/impact', '/collisions']);
  } finally {
    await server.close();
  }
});

test('a server that is down or slow costs the turn no more than the budget, and says nothing', async () => {
  const slow = await startServer({ delayMs: 5000, impact: { status: 200, body: sessionAnswer('x', [warning('active', 'src/a.ts', 'steered')]) } });
  try {
    const result = await runStop(warned(freshSession()), slow.url, home(slow.url));
    assert.deepEqual([result.code, result.stdout, result.stderr], [0, '', '']);
    assert.ok(result.elapsed < within(2500), `stop took ${result.elapsed}ms with a slow server`);
  } finally {
    await slow.close();
  }

  const dead = await startServer();
  const url = dead.url;
  await dead.close();
  const result = await runStop(warned(freshSession()), url, home(url));
  assert.deepEqual([result.code, result.stdout, result.stderr], [0, '', '']);
  assert.ok(result.elapsed < within(2500), `stop took ${result.elapsed}ms with the server down`);
});

// Every dialect in hooks/dialects/ gets the receipt: the generic hook waits for
// stop.mjs and hands its message to the dialect, as it does the overlap note.
// It is of what is said and holds the hook to no time, and here two nodes start
// one inside the other, so on a slow machine the hooks' own budget stretches as
// it does in fixtures.mjs: past it the hook says nothing, which is right under
// an agent and reads here as a receipt that was lost.
test('the generic hook carries the receipt to its dialects, as text for plain and as the result for json', async () => {
  const env = SLOWNESS > 1 ? { AGENTMASH_TIMEOUT_MS: String(within(1500)) } : {};
  const server = await startServer();
  const signed = home(server.url);
  try {
    for (const dialect of ['plain', 'json']) {
      const sessionId = warned(freshSession());
      server.state.impact = { status: 200, body: sessionAnswer(sessionId, [warning('active', 'src/a.ts', 'steered')]) };
      const input = { agentmash: 1, session_id: sessionId, cwd: tempDir('agentmash-receipt-generic-') };
      const result = await runStop(sessionId, server.url, signed, { script: 'agent_hook.mjs', args: ['stop', '--client', 'acme', '--dialect', dialect], input, env });
      assert.equal(result.code, 0, dialect);
      const text = dialect === 'json' ? JSON.parse(result.stdout).text : result.stdout;
      assert.match(text, /agentmash this session: warned your agent once about files alim's Codex was working on, and it steered away from that file\./, dialect);
    }
  } finally {
    await server.close();
  }
});
