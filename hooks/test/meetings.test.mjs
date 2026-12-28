// What reading meetings keeps on this machine (hooks/meetings.mjs): files that
// are the person's alone, one renewal of a sign-in at a time, and nothing left
// after disconnecting.

import { tempDir } from './tmp.mjs';
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openClient, signIn } from '../meetings_client.mjs';
import {
  NOTE_CALLS_AN_HOUR,
  connections,
  disconnect,
  disconnectAll,
  meetingsPaths,
  patchState,
  readState,
  saveSignIn,
  signInStore,
  spendNoteCall,
} from '../meetings.mjs';
import { startProvider } from './fixtures/meetings-fake-provider.mjs';
import { within } from '../../tools/test-timing.mjs';

const WINDOWS = process.platform === 'win32';
const REFRESH = fileURLToPath(new URL('./fixtures/meetings-refresh.mjs', import.meta.url));

const running = [];
after(() => Promise.all(running.map((p) => p.close())));
beforeEach(() => {
  process.env.AGENTMASH_HOME = tempDir('agentmash-meetings-');
});

/** A fake note-taker this machine is connected to. */
async function connected(kind = 'granola') {
  const p = await startProvider({ kind });
  running.push(p);
  await saveSignIn(kind, await signIn({ provider: kind, server: p.url, open: (url) => p.browse(url) }), { account: { name: 'Dana Example', email: '' } });
  const store = signInStore(kind);
  return { p, store, paths: meetingsPaths(kind), client: openClient({ provider: kind, server: p.url, store, gapMs: 0 }) };
}

/** Every file and folder under `dir`, by its path from there. */
const under = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).sort() : null);
const mode = (file) => fs.statSync(file).mode & 0o777;

test('everything is readable by the person alone', { skip: WINDOWS }, async () => {
  const { dir } = meetingsPaths();
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 }); // there already, and open to all
  fs.chmodSync(dir, 0o755);
  const { p, client, paths } = await connected();
  const check = () => {
    for (const folder of [dir, paths.own]) assert.equal(mode(folder), 0o700, folder);
    for (const file of [paths.signin, paths.state]) assert.equal(mode(file), 0o600, file);
  };
  check();
  p.expireAccess();
  await client.callTool('get_account_info');
  patchState('granola', { last_pass_at: new Date().toISOString() });
  check();
  assert.deepEqual(under(dir), ['granola', 'granola/signin.json', 'granola/state.json'], 'no lock and no temporary file is left');
});

test('nobody ever reads half a sign-in', async () => {
  const { store, paths } = await connected();
  const saved = store.read();
  const before = fs.statSync(paths.signin).ino;
  store.write({ ...saved, access_token: 'next' });
  if (!WINDOWS) assert.notEqual(fs.statSync(paths.signin).ino, before, 'a new file takes the place of the old one');
  assert.equal(store.read().access_token, 'next');
  fs.writeFileSync(paths.signin, '{"access_tok');
  assert.equal(store.read(), null);
  assert.equal(connections()[0].signed_in, false);
});

test('six processes that find the same ended token renew it once', async () => {
  const { p, store } = await connected();
  const go = path.join(process.env.AGENTMASH_HOME, 'go');
  p.expireAccess();
  p.play('token', 'slow', { ms: 150 }); // long enough for all of them to be waiting
  const children = Array.from({ length: 6 }, () => spawn(process.execPath, [REFRESH, 'granola', p.url, go], { stdio: ['ignore', 'pipe', 'inherit'] }));
  const said = children.map((child) => {
    const out = { text: '' };
    child.stdout.on('data', (d) => (out.text += d));
    out.ready = new Promise((resolve) => child.stdout.once('data', resolve));
    out.over = new Promise((resolve) => child.once('close', resolve));
    return out;
  });
  await Promise.all(said.map((s) => s.ready));
  const spent = store.read().refresh_token;
  fs.writeFileSync(go, '');
  await Promise.all(said.map((s) => s.over));
  assert.deepEqual(said.map((s) => s.text), Array(6).fill('ready\nok\n'));
  assert.equal(p.to('token').filter((r) => r.body.refresh_token === spent).length, 1);
  assert.deepEqual(p.faults, []);
  assert.equal(p.live(), 1);
});

test('two calls in one process renew it once as well', async () => {
  const { p, store } = await connected();
  p.expireAccess();
  const clients = [1, 2, 3].map(() => openClient({ provider: 'granola', server: p.url, store: signInStore('granola'), gapMs: 0 }));
  await Promise.all(clients.map((c) => c.callTool('get_account_info')));
  assert.equal(p.to('token').filter((r) => r.body.grant_type === 'refresh_token').length, 1);
  assert.deepEqual(p.faults, []);
  assert.ok(store.read().access_token);
});

test('a lock whose holder died is taken at once', async () => {
  const { p, client, paths } = await connected();
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  for (const word of [`${dead} aaaaaaaaaaaaaaaa`, `${process.pid} somebody-before-us`]) {
    p.expireAccess();
    fs.mkdirSync(paths.lock);
    fs.writeFileSync(path.join(paths.lock, 'holder'), word);
    const started = Date.now();
    await client.callTool('get_account_info');
    assert.ok(Date.now() - started < 10_000, 'long before the 20 s a living holder gets');
    assert.equal(fs.existsSync(paths.lock), false);
  }
});

test('a lock that a living process never lets go of is waited for, and then taken', async () => {
  const { paths } = await connected();
  const store = signInStore('granola', { patienceMs: 400 });
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    fs.mkdirSync(paths.lock);
    fs.writeFileSync(path.join(paths.lock, 'holder'), `${holder.pid} bbbbbbbbbbbbbbbb`);
    const started = Date.now();
    assert.equal(await store.alone(() => 'done'), 'done');
    assert.ok(Date.now() - started >= 350, 'not before its time');
  } finally {
    holder.kill();
  }
});

test('what a holder does is over before the next one begins, whatever it throws', async () => {
  await connected();
  const order = [];
  const work = (name) => async () => {
    order.push(`${name} in`);
    await new Promise((resolve) => setTimeout(resolve, 60));
    order.push(`${name} out`);
    if (name === 'a') throw new Error('no luck');
  };
  const a = signInStore('granola').alone(work('a'));
  const b = signInStore('granola').alone(work('b'));
  await assert.rejects(a, /no luck/);
  await b;
  assert.deepEqual(order, ['a in', 'a out', 'b in', 'b out']);
});

test('a sign-in that is over stays known without its tokens', async () => {
  const { p, client, paths } = await connected();
  p.revoke();
  await assert.rejects(client.callTool('get_account_info'), (err) => err.code === 'signed_out');
  const kept = JSON.parse(fs.readFileSync(paths.signin, 'utf8'));
  assert.equal(kept.access_token, undefined);
  assert.equal(kept.refresh_token, undefined);
  assert.ok(kept.ended_at);
  assert.equal(connections()[0].signed_in, false);
  const asked = p.to('revoke').length;
  assert.equal((await disconnect('granola')).ended, true, 'and disconnecting has nothing left to end');
  assert.equal(p.to('revoke').length, asked);
});

test('a refusal of one token does not end the sign-in another process has renewed since', async () => {
  const { p, client, store } = await connected();
  // both turned away; and before the second answer is here, somebody else has renewed it
  p.play('mcp', 'fail', { status: 401, times: 1 });
  p.play('mcp', 'fail', { status: 401, times: 1, after: 200 });
  const call = client.callTool('get_account_info').catch((err) => err.code);
  const until = Date.now() + within(5000);
  while (p.to('mcp').filter((r) => r.headers.authorization).length < 2 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
  store.write({ ...store.read(), access_token: 'renewed-elsewhere' });
  assert.equal(await call, 'signed_out');
  assert.equal(store.read().access_token, 'renewed-elsewhere');
});

test('the state is kept for a note-taker that is connected, and for no other', async () => {
  assert.equal(readState('granola'), null);
  assert.equal(patchState('granola', { last_pass_at: 'x' }), false);
  assert.equal(under(meetingsPaths().dir), null, 'nothing is made by asking');
  assert.deepEqual(connections(), []);
  await connected();
  assert.equal(patchState('granola', { last_pass_at: '2026-12-27T10:00:00.000Z' }), true);
  const [only, ...rest] = connections();
  assert.deepEqual(rest, []);
  assert.equal(only.label, 'Granola');
  assert.equal(only.signed_in, true);
  assert.equal(only.account.name, 'Dana Example');
  assert.equal(only.last_pass_at, '2026-12-27T10:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(only), /token|access_|refresh_/);
  assert.throws(() => meetingsPaths('../../elsewhere'));
});

test('eight reads an hour and no more, across processes and restarts', async () => {
  await connected();
  const start = Date.now();
  for (let i = 0; i < NOTE_CALLS_AN_HOUR; i++) assert.equal(spendNoteCall('granola', start + i), true);
  assert.equal(spendNoteCall('granola', start + 1000), false);
  assert.equal(spendNoteCall('granola', start + 3_600_000), true, 'the first one is an hour old');
  assert.equal(spendNoteCall('granola', start + 3_600_000), false);
  assert.equal(spendNoteCall('wispr', start), false, 'not connected');
});

// ── disconnecting ───────────────────────────────────────────────────────────

test('disconnect leaves nothing here and nothing at the provider', async () => {
  const { p, client, paths } = await connected();
  patchState('granola', { trouble: 'busy' });
  fs.writeFileSync(path.join(paths.own, 'anything-else.json'), '{}');
  assert.deepEqual(await disconnect('granola'), { provider: 'granola', label: 'Granola', ended: true });
  assert.equal(fs.existsSync(paths.dir), false, 'the folder itself is gone');
  assert.equal(p.live(), 0);
  assert.deepEqual(connections(), []);
  // and what still runs finds nothing to write to
  assert.equal(patchState('granola', { trouble: 'late' }), false);
  await assert.rejects(client.callTool('get_account_info'), (err) => err.code === 'signed_out');
  assert.throws(() => signInStore('granola').write({ access_token: 'late' }), (err) => err.code === 'signed_out');
  assert.equal(fs.existsSync(paths.dir), false);
  assert.equal(await disconnect('granola'), null);
});

test('one of two goes, and the other is left as it was', async () => {
  const granola = await connected('granola');
  const wispr = await connected('wispr');
  await disconnect('granola');
  assert.deepEqual(under(meetingsPaths().dir), ['wispr', 'wispr/signin.json', 'wispr/state.json']);
  assert.equal(granola.p.live(), 0);
  await wispr.client.callTool('get_account_info');
  assert.deepEqual((await disconnectAll()).map((d) => [d.provider, d.ended]), [['wispr', true]]);
  assert.equal(fs.existsSync(meetingsPaths().dir), false);
});

test('a provider that is down, slow or has nothing to end it with changes nothing here', async () => {
  for (const mood of [['fail', {}], ['slow', { ms: 2000 }], ['garbage', { }], ['redirect', {}]]) {
    const { p, paths } = await connected();
    p.play('revoke', ...mood);
    const gone = await disconnect('granola', { limitMs: 200 });
    assert.equal(fs.existsSync(paths.dir), false, mood[0]);
    if (mood[0] !== 'garbage') assert.equal(gone.ended, false, mood[0]);
    assert.deepEqual(p.elsewhere, []);
  }
});

test('disconnecting while the sign-in is renewed waits, and ends the new one', async () => {
  const { p, client, paths } = await connected();
  p.expireAccess();
  p.play('token', 'slow', { ms: 200 });
  const call = client.callTool('get_account_info').catch((err) => err.code);
  const until = Date.now() + within(3000);
  while (!fs.existsSync(paths.lock) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(fs.existsSync(paths.lock), 'the renewal is under way');
  assert.equal((await disconnect('granola')).ended, true);
  await call;
  assert.equal(p.live(), 0, 'the tokens that were just made do not live on');
  assert.equal(fs.existsSync(paths.dir), false);
  assert.deepEqual(p.faults, []);
});

test('what an interrupted disconnect left is taken away by the next one', async () => {
  const { paths } = await connected();
  await connected('wispr');
  fs.mkdirSync(path.join(paths.dir, '.gone-abc'));
  fs.writeFileSync(path.join(paths.dir, '.gone-abc', 'signin.json'), '{}');
  await disconnect('granola');
  assert.deepEqual(fs.readdirSync(paths.dir), ['wispr']);
});
