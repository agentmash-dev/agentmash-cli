// The client that talks to a note-taker (hooks/meetings_client.mjs), against a
// fake one on this machine in all its moods: the sign-in, the tokens, the
// protocol, and what it refuses to ask for.

import './tmp.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { MeetingsError, NOTE_TAKERS, memoryStore, openClient, revokeSignIn, serverOf, signIn } from '../meetings_client.mjs';
import { NOTE_WORDS, meeting, startProvider } from './fixtures/meetings-fake-provider.mjs';
import { within } from '../../tools/test-timing.mjs';

const running = [];
after(() => Promise.all(running.map((p) => p.close())));

async function provider(options) {
  const p = await startProvider(options);
  running.push(p);
  return p;
}

const QUICK = { requestMs: within(4000), limitMs: within(4000) };

/** Signs in with the fake one's browser. */
const connect = (p, options = {}) => signIn({ provider: p.kind, server: p.url, open: (url) => p.browse(url), ...QUICK, ...options });

/** A client that is signed in, with the store it uses. */
async function signedIn(options, clientOptions = {}) {
  const p = await provider(options);
  const store = memoryStore(await connect(p));
  const client = openClient({ provider: p.kind, server: p.url, store, requestMs: within(4000), gapMs: 0, ...clientOptions });
  return { p, store, client };
}

/** The MeetingsError `run` ends with: its code. Its text is checked for being a sentence that holds nothing of the provider's. */
async function codeOf(run) {
  try {
    await run;
  } catch (err) {
    assert.ok(err instanceof MeetingsError, `not an error of ours: ${err?.stack}`);
    assert.match(err.message, /^[A-Za-z].*[.]$/, 'a whole sentence');
    assert.doesNotMatch(err.message, /[—–]/, 'no long dashes');
    assert.equal(err.cause, undefined, 'the cause may hold a piece of the answer');
    for (const word of [...NOTE_WORDS, '<html>', 'secret-in-the-answer']) assert.ok(!`${err.stack}${JSON.stringify(err)}`.includes(word), `the error says ${word}`);
    return err.code;
  }
  return 'no error';
}

/** What a server on this machine answers to `text`, sent as it is. */
const raw = (port, text) =>
  new Promise((resolve, reject) => {
    let got = '';
    const socket = net.connect(Number(port), '127.0.0.1', () => socket.write(text));
    socket.on('data', (d) => (got += d));
    socket.setTimeout(within(3000), () => socket.destroy(new Error('no answer')));
    socket.on('error', reject);
    socket.on('close', () => resolve(got));
  });

// ── signing in ──────────────────────────────────────────────────────────────

for (const kind of ['granola', 'wispr']) {
  test(`the whole sign-in to ${kind}, from the first 401 to a call`, async () => {
    const p = await provider({ kind });
    let opened = null;
    let last = null;
    const saved = await connect(p, {
      open: async (url) => {
        opened = new URL(url);
        last = await p.browse(url);
      },
    });
    assert.deepEqual(p.faults, []);

    const asked = Object.fromEntries(opened.searchParams);
    assert.equal(opened.origin, p.issuer);
    assert.equal(asked.code_challenge_method, 'S256');
    assert.equal(asked.resource, p.url, 'the exact value of the metadata');
    assert.equal(asked.scope, kind === 'granola' ? 'mcp offline_access' : 'openid offline_access');
    assert.match(asked.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    assert.equal(last.status, 200);
    assert.match(last.text, /You can close this tab/);

    const [registered] = p.to('register');
    assert.equal(registered.body.token_endpoint_auth_method, 'none');
    assert.equal(registered.body.application_type, 'native');
    assert.deepEqual(registered.body.redirect_uris, [asked.redirect_uri]);

    const [token] = p.to('token');
    assert.equal(token.body.resource, p.url);
    assert.equal(crypto.createHash('sha256').update(token.body.code_verifier).digest('base64url'), asked.code_challenge);
    assert.ok(!opened.href.includes(token.body.code_verifier), 'the verifier never goes through the browser');

    assert.equal(saved.server, p.url);
    assert.equal(saved.issuer, p.issuer);
    assert.ok(saved.access_token && saved.refresh_token && saved.client_id);
    assert.ok(Math.abs(saved.expires_at - Date.now() - 3_600_000) < within(5000));

    const client = openClient({ provider: kind, server: p.url, store: memoryStore(saved), gapMs: 0 });
    const got = await client.callTool('get_account_info');
    assert.equal(JSON.parse(got.content[0].text).email, 'dana@example.test');
    await client.close();
    assert.equal(p.requests.at(-1).method, 'DELETE', 'the session is ended');
    assert.deepEqual(p.faults, []);
  });
}

test('two sign-ins use other ports, states and verifiers', async () => {
  const p = await provider();
  await connect(p);
  await connect(p);
  const [a, b] = p.to('authorize').map((r) => r.query);
  for (const name of ['state', 'code_challenge', 'client_id']) assert.notEqual(a[name], b[name], name);
});

test('the server is found without a word in its 401', async () => {
  const p = await provider({ kind: 'wispr' });
  p.quietChallenge = true;
  assert.ok((await connect(p)).access_token);
  assert.deepEqual(p.faults, []);
});

test('a no in the browser ends it, and no token is asked for', async () => {
  const p = await provider();
  p.callback = { error: 'access_denied', error_description: 'secret-in-the-answer' };
  let last;
  assert.equal(await codeOf(connect(p, { open: async (url) => (last = await p.browse(url)) })), 'declined');
  assert.match(last.text, /Nothing was connected/);
  assert.equal(p.to('token').length, 0);
});

test('an admin or a plan that says no in the browser is told apart from the person', async () => {
  const p = await provider();
  p.callback = { error: 'access_denied', error_description: 'MCP access has been disabled by your organization\'s administrator.' };
  assert.equal(await codeOf(connect(p)), 'admin_off');
  p.callback = { error: 'access_denied', error_description: 'Upgrade to a paid plan' };
  assert.equal(await codeOf(connect(p)), 'plan');
});

test('an answer with another state is turned away, and the wait goes on', async () => {
  const p = await provider();
  const saved = await connect(p, {
    open: async (url) => {
      p.callback = { state: 'somebody-elses' };
      const wrong = await p.browse(url);
      assert.equal(wrong.status, 400);
      assert.equal(p.to('token').length, 0, 'its code is not used');
      p.callback = { state: null };
      assert.equal((await p.browse(url)).status, 400);
      // an address that is none must not end the command: anything on this machine can send one
      const { port } = new URL(new URL(url).searchParams.get('redirect_uri'));
      assert.match(await raw(port, 'GET // HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'), /^HTTP\/1\.1 404/);
      const elsewhere = await fetch(new URL('/', new URL(url).searchParams.get('redirect_uri')));
      assert.equal(elsewhere.status, 404);
      p.callback = {};
      assert.equal((await p.browse(url)).status, 200);
    },
  });
  assert.ok(saved.access_token);
  assert.equal(p.to('token').length, 1);
});

test('another issuer in the answer, or none, ends it before the code is used', async () => {
  for (const iss of ['https://evil.example.test', null]) {
    const p = await provider();
    p.callback = { iss };
    assert.equal(await codeOf(connect(p)), 'unsafe');
    assert.equal(p.to('token').length, 0);
  }
  // one that never said it would name itself may leave it out, and may still not name another
  const quiet = await provider();
  quiet.metadata = { authorization_response_iss_parameter_supported: undefined };
  quiet.callback = { iss: null };
  assert.ok((await connect(quiet)).access_token);
  quiet.callback = { iss: 'https://evil.example.test' };
  assert.equal(await codeOf(connect(quiet)), 'unsafe');
});

test('metadata that does not hold together stops it before anything is registered', async () => {
  const cases = [
    [{ metadata: { issuer: 'https://evil.example.test' } }, 'unsafe'],
    [{ metadata: { code_challenge_methods_supported: ['plain'] } }, 'unsafe'],
    [{ metadata: { code_challenge_methods_supported: undefined } }, 'unsafe'],
    [{ metadata: { token_endpoint: 'http://192.0.2.1/token' } }, 'unsafe'],
    [{ metadata: { authorization_endpoint: 'file:///Applications' } }, 'unsafe'],
    [{ metadata: { revocation_endpoint: 'javascript:alert(1)' } }, 'unsafe'],
    [{ metadata: { registration_endpoint: undefined } }, 'changed'],
    [{ resourceMetadata: { resource: 'https://evil.example.test/mcp' } }, 'unsafe'],
    [{ resourceMetadata: { authorization_servers: ['http://192.0.2.1'] } }, 'unsafe'],
    [{ resourceMetadata: { authorization_servers: [] } }, 'changed'],
  ];
  for (const [over, code] of cases) {
    const p = await provider();
    Object.assign(p, over);
    assert.equal(await codeOf(connect(p)), code, JSON.stringify(over));
    assert.equal(p.to('register').length, 0);
    assert.equal(p.to('authorize').length, 0);
  }
});

test('nobody in the browser: it ends in its time and lets go of the port', async () => {
  const p = await provider();
  let redirect;
  assert.equal(await codeOf(connect(p, { limitMs: 150, open: (url) => void (redirect = new URL(url).searchParams.get('redirect_uri')) })), 'slow');
  await assert.rejects(fetch(redirect), 'nothing listens there any more');
});

test('every step of the sign-in says what went wrong: slow, busy, down, and not JSON', async () => {
  for (const at of ['resource', 'issuer', 'register', 'token']) {
    const p = await provider();
    p.play(at, 'garbage');
    assert.equal(await codeOf(connect(p)), 'not_json', `${at} is not JSON`);
    p.calm();
    p.play(at, 'busy', { retryAfter: 7 });
    assert.equal(await codeOf(connect(p)), 'busy', `${at} is busy`);
    p.calm();
    p.play(at, 'fail', { status: 503, text: 'secret-in-the-answer' });
    assert.equal(await codeOf(connect(p)), 'unreachable', `${at} is down`);
    p.calm();
    p.play(at, 'slow', { ms: 1500 });
    assert.equal(await codeOf(connect(p, { requestMs: 300 })), 'slow', `${at} is slow`);
    p.calm();
    p.play(at, 'stall');
    assert.equal(await codeOf(connect(p, { requestMs: 300 })), 'slow', `${at} stops in the middle`);
  }
});

test('no redirect is followed, with a token or without', async () => {
  for (const at of ['resource', 'issuer', 'register', 'token']) {
    const p = await provider();
    p.play(at, 'redirect');
    assert.equal(await codeOf(connect(p)), 'refused', at);
    assert.deepEqual(p.elsewhere, []);
  }
  const { p, client } = await signedIn();
  p.play('mcp', 'redirect');
  assert.equal(await codeOf(client.callTool('get_account_info')), 'refused');
  assert.deepEqual(p.elsewhere, []);
});

// ── tokens ──────────────────────────────────────────────────────────────────

test('an access token that ended is renewed once, and the call goes through', async () => {
  const { p, store, client } = await signedIn();
  const before = store.read();
  p.expireAccess();
  await client.callTool('get_account_info');
  assert.equal(p.to('token').filter((r) => r.body.grant_type === 'refresh_token').length, 1);
  assert.equal(p.to('token').at(-1).body.resource, p.url);
  assert.notEqual(store.read().access_token, before.access_token);
  assert.notEqual(store.read().refresh_token, before.refresh_token, 'the new refresh token is kept');
  p.expireAccess();
  await client.callTool('get_account_info');
  assert.deepEqual(p.faults, [], 'no refresh token was spent twice');
});

test('one that is about to end is renewed before it is used', async () => {
  const { p, store, client } = await signedIn();
  store.write({ ...store.read(), expires_at: Date.now() + 20_000 });
  const seen = p.to('mcp').length;
  await client.callTool('get_account_info');
  assert.ok(store.read().expires_at > Date.now() + 60_000);
  assert.ok(p.to('mcp').slice(seen).every((r) => r.headers.authorization === `Bearer ${store.read().access_token}`));
});

test('a provider that sends no new refresh token leaves the old one in use', async () => {
  const { p, store, client } = await signedIn();
  p.expireAccess();
  p.tokenAnswer = { refresh_token: undefined };
  const { refresh_token } = store.read();
  await client.callTool('get_account_info');
  assert.equal(store.read().refresh_token, refresh_token);
});

test('a sign-in that was taken back is over: it says so, and asks for nothing more', async () => {
  const { p, store, client } = await signedIn();
  p.revoke();
  assert.equal(await codeOf(client.callTool('get_account_info')), 'signed_out');
  assert.equal(store.read(), null);
  const seen = p.requests.length;
  assert.equal(await codeOf(client.callTool('get_account_info')), 'signed_out');
  assert.equal(p.requests.length, seen);
});

test('without a refresh token the end of the access token is the end of the sign-in', async () => {
  const p = await provider();
  p.withoutRefresh = true;
  const store = memoryStore(await connect(p));
  p.expireAccess();
  const client = openClient({ provider: 'granola', server: p.url, store, gapMs: 0 });
  assert.equal(await codeOf(client.callTool('get_account_info')), 'signed_out');
});

test('a renewal that only failed for now does not end the sign-in', async () => {
  const { p, store, client } = await signedIn();
  for (const [does, code, more] of [['busy', 'busy', { retryAfter: 3 }], ['fail', 'unreachable', {}], ['garbage', 'not_json', {}]]) {
    p.expireAccess();
    p.play('token', does, { times: 1, ...more });
    assert.equal(await codeOf(client.callTool('get_account_info')), code);
    assert.ok(store.read().refresh_token);
  }
  await client.callTool('get_account_info');
  assert.deepEqual(p.faults, []);
});

test('a server that turns a new token away as well has ended the sign-in', async () => {
  const { p, store, client } = await signedIn();
  p.play('mcp', 'fail', { status: 401 });
  assert.equal(await codeOf(client.callTool('get_account_info')), 'signed_out');
  assert.equal(p.to('mcp').filter((r) => r.headers.authorization).length, 2);
  assert.equal(store.read(), null, 'and nobody goes on trying');
});

test('a sign-in made for one address is never sent to another', async () => {
  const { store } = await signedIn();
  const other = await provider();
  const client = openClient({ provider: 'granola', server: other.url, store, gapMs: 0 });
  assert.equal(await codeOf(client.callTool('get_account_info')), 'signed_out');
  assert.equal(other.requests.length, 0);
});

test('ending a sign-in ends it at the provider, and a provider that does not answer holds nobody up', async () => {
  const { p, store } = await signedIn();
  assert.equal(await revokeSignIn(store.read()), true);
  assert.equal(p.live(), 0);
  p.play('revoke', 'slow', { ms: 3000 });
  const started = Date.now();
  assert.equal(await revokeSignIn(store.read(), { limitMs: 200 }), false);
  assert.ok(Date.now() - started < within(1500));
  assert.equal(await revokeSignIn(null), false);
  assert.equal(await revokeSignIn({ ...store.read(), revocation_endpoint: null }), false);
});

// ── what it never asks for ──────────────────────────────────────────────────

test('a tool or an argument that is not on the list is refused before any request is made', async () => {
  for (const kind of ['granola', 'wispr']) {
    const { p, client } = await signedIn({ kind });
    const read = kind === 'granola' ? 'get_meetings' : 'get_meeting';
    const seen = p.requests.length;
    const asked = [
      ['update_summary', { meeting_id: 'm1' }],
      ['share_meeting', { meeting_id: 'm1' }],
      ['get_meeting_transcript', { meeting_id: 'm1' }],
      ['update_task', {}],
      ['__proto__', {}],
      ['constructor', {}],
      ['toString', {}],
      [undefined, {}],
      [['get_account_info'], {}],
      ['get_account_info', { anything: 'x' }],
      ['search_meetings', { query: 'pay' }],
      [read, { meeting_id: 'm1', view_transcript: {} }],
      [read, { meeting_id: 'm1', view_content: { start_char: 0 } }],
      [read, { meeting_id: { view_transcript: {} } }],
      [read, { meeting_id: '' }],
      [read, { meeting_id: 'm'.repeat(501) }],
      [read, { meeting_id: 'm1', [Symbol('x')]: 1 }],
      [read, []],
      [read, null],
      [read, 'm1'],
    ];
    if (kind === 'granola') asked.push([read, { meeting_ids: [] }], [read, { meeting_ids: ['m1', { view_transcript: {} }] }], [read, { meeting_ids: Array(11).fill('m') }]);
    for (const [name, args] of asked) assert.equal(await codeOf(client.callTool(name, args)), 'not_allowed', `${kind}: ${String(name)} ${JSON.stringify(args)}`);
    assert.equal(p.requests.length, seen);
    assert.deepEqual(p.faults, []);
  }
});

test('what is sent is what was checked', async () => {
  const { p, client } = await signedIn({ kind: 'wispr', meetings: [meeting('m1')] });
  // JSON.stringify asks an object how it wants to be written, and that must not be a way around the list
  const sly = Object.assign(Object.create({ toJSON: () => ({ meeting_id: 'm1', view_transcript: {} }) }), { meeting_id: 'm1' });
  await client.callTool('get_meeting', sly);
  assert.deepEqual(p.to('get_meeting')[0].body.params, { name: 'get_meeting', arguments: { meeting_id: 'm1' } });
  let reads = 0;
  const turning = { get meeting_id() { return reads++ ? { view_transcript: {} } : 'm1'; } };
  assert.equal(await codeOf(client.callTool('get_meeting', turning)), 'not_allowed');
  assert.deepEqual(p.faults, []);
});

test('the list cannot be changed, and holds nothing that writes or gives a transcript', () => {
  assert.throws(() => (NOTE_TAKERS.granola.tools.update_summary = {}), TypeError);
  assert.throws(() => (NOTE_TAKERS.wispr.tools.get_meeting.view_transcript = 'text'), TypeError);
  assert.deepEqual(Object.keys(NOTE_TAKERS.granola.tools).sort(), ['get_account_info', 'get_meetings', 'search_meetings']);
  assert.deepEqual(Object.keys(NOTE_TAKERS.wispr.tools).sort(), ['get_account_info', 'get_meeting', 'search_meetings']);
  assert.doesNotMatch(JSON.stringify(NOTE_TAKERS), /transcript|query|update|share|delete|create/);
});

test('a client has no way through it to another method of the server', async () => {
  const { client } = await signedIn();
  assert.deepEqual(Object.keys(client).sort(), ['callTool', 'close', 'listTools', 'provider']);
});

test('an address set for a test is one on this machine, or nothing is asked', () => {
  assert.equal(serverOf('granola', {}), 'https://mcp.granola.ai/mcp');
  assert.equal(serverOf('wispr', {}), 'https://api.wisprflow.ai/connect/mcp');
  assert.equal(serverOf('granola', { AGENTMASH_MEETINGS_GRANOLA_URL: 'http://127.0.0.1:9/mcp' }), 'http://127.0.0.1:9/mcp');
  for (const url of ['https://evil.example.test/mcp', 'http://127.0.0.1.example.test/', 'http://localhost.example.test', 'nonsense']) {
    assert.throws(() => serverOf('granola', { AGENTMASH_MEETINGS_GRANOLA_URL: url }), (err) => err.code === 'unsafe', url);
  }
});

// ── the protocol ────────────────────────────────────────────────────────────

test('answers that come as a stream are read as far as they are needed', async () => {
  const { p, client } = await signedIn({ meetings: [meeting('m1')] });
  p.stream = true;
  const got = await client.callTool('get_meetings', { meeting_ids: ['m1'] });
  assert.equal(JSON.parse(got.content[0].text).meetings[0].id, 'm1');
  assert.ok((await client.listTools()).length > 3);
  assert.deepEqual(p.faults, []);
});

test('a server without sessions, and one that forgets them', async () => {
  const none = await signedIn({ sessions: false });
  await none.client.callTool('get_account_info');
  assert.deepEqual(none.p.faults, []);

  const { p, client } = await signedIn();
  await client.callTool('get_account_info');
  p.dropSessions();
  await client.callTool('get_account_info');
  assert.equal(p.to('initialize').filter((r) => r.headers.authorization).length, 2);
  assert.deepEqual(p.faults, []);
});

test('an older version of the protocol is spoken, an unknown one is not', async () => {
  const old = await signedIn({ version: '2025-03-26' });
  await old.client.callTool('get_account_info');
  assert.deepEqual(old.p.faults, []);
  const next = await signedIn({ version: '2031-01-01' });
  assert.equal(await codeOf(next.client.callTool('get_account_info')), 'changed');
  assert.equal(next.p.to('tools/call').length, 0);
});

test('a call says what went wrong: slow, busy with its time, down, and not JSON', async () => {
  const { p, client } = await signedIn({ meetings: [meeting('m1')] }, { requestMs: within(800) });
  await client.callTool('get_account_info');
  const ask = () => client.callTool('get_meetings', { meeting_ids: ['m1'] });
  const moods = [
    ['slow', { ms: within(800) * 3 }, 'slow'],
    ['stall', {}, 'slow'],
    ['garbage', { text: `<html>${NOTE_WORDS.join(' ')}` }, 'not_json'],
    ['garbage', { type: 'application/json', text: `{"jsonrpc": "2.0", ${NOTE_WORDS.join(' ')}` }, 'not_json'],
    ['garbage', { type: 'application/json', text: '{"hello":"there"}' }, 'changed'],
    ['garbage', { type: 'text/event-stream', text: 'data: nothing\n\n' }, 'changed'],
    ['fail', { status: 502, text: NOTE_WORDS.join(' ') }, 'unreachable'],
    ['fail', { status: 400, text: NOTE_WORDS.join(' ') }, 'refused'],
    ['fail', { status: 403, text: NOTE_WORDS.join(' ') }, 'refused'],
    ['say', { text: NOTE_WORDS.join(' ') }, 'refused'],
  ];
  for (const [does, more, code] of moods) {
    p.calm();
    p.play('get_meetings', does, more);
    assert.equal(await codeOf(ask()), code, `${does} ${JSON.stringify(more)}`);
  }
  p.calm();
  await ask();
});

test('too many requests: the wait the provider names is passed on, and has an end', async () => {
  const { p, client } = await signedIn();
  await client.callTool('get_account_info');
  const waitFor = async (retryAfter) => {
    p.calm();
    p.play('get_account_info', 'busy', { retryAfter });
    const err = await client.callTool('get_account_info').catch((e) => e);
    assert.equal(err.code, 'busy');
    return err.retryAfterMs;
  };
  assert.equal(await waitFor(12), 12_000);
  assert.equal(await waitFor(undefined), 60_000);
  assert.equal(await waitFor('soon'), 60_000);
  assert.equal(await waitFor(9_999_999), 3_600_000);
  const dated = await waitFor(new Date(Date.now() + 90_000).toUTCString());
  assert.ok(dated > 60_000 && dated <= 90_000);
  p.calm();
  p.play('get_account_info', 'say', { text: 'Too many requests, please slow down.' });
  assert.equal(await codeOf(client.callTool('get_account_info')), 'busy');
});

test('a refusal because of a plan, an admin or a setting is said as exactly that', async () => {
  const { p, client } = await signedIn({ kind: 'wispr' });
  const says = [
    ['Cloud Sync must be enabled to use this feature.', 'cloud_sync'],
    ['This feature is not available for HIPAA-covered accounts.', 'hipaa'],
    ["MCP access has been disabled by your organization's administrator.", 'admin_off'],
    ['Upgrade your plan to use this tool.', 'plan'],
  ];
  for (const [text, code] of says) {
    p.calm();
    p.play('get_account_info', 'say', { text });
    assert.equal(await codeOf(client.callTool('get_account_info')), code);
    p.calm();
    p.play('mcp', 'fail', { status: 403, text: JSON.stringify({ error: text }) });
    assert.equal(await codeOf(client.callTool('get_account_info')), code);
  }
});

test('calls keep the distance the free plan asks for', async () => {
  const { p, client } = await signedIn({}, { gapMs: 200 });
  const at = [];
  for (let i = 0; i < 3; i++) {
    await client.callTool('get_account_info');
    at.push(Date.now());
  }
  assert.equal(p.to('get_account_info').length, 3);
  assert.ok(at[2] - at[0] >= 390, `${at[2] - at[0]} ms`);
});

test('nobody there at all', async () => {
  const { p, client } = await signedIn();
  await p.close();
  running.splice(running.indexOf(p), 1);
  assert.equal(await codeOf(client.callTool('get_account_info')), 'unreachable');
  assert.equal(await codeOf(connect(p)), 'unreachable');
});
