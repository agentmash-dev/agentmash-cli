// One pass over a person's meeting notes (hooks/meetings_worker.mjs), run as
// the hook starts it: against a fake note-taker, a server that answers what
// the contract says, and a stand-in for `claude`. No real provider, server or
// model is ever asked.

import { tempDir } from './tmp.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { signIn } from '../meetings_client.mjs';
import * as meetings from '../meetings.mjs';
import { startProvider } from './fixtures/meetings-fake-provider.mjs';
import { SPACE, startAgentmash } from './fixtures/meetings-fake-agentmash.mjs';
import { within } from '../../tools/test-timing.mjs';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const WORKER = file('../meetings_worker.mjs');
const HOUR = 60 * 60_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// whoever runs these may have an account or a gateway of their own in their shell
for (const name of meetings.claudeOf().names) delete process.env[name];

const open = [];
after(() => Promise.all(open.map((one) => one.close())));

// words that are nowhere but in the note, and must stay there
const PRIVATE = 'zebra-quartz';
const NOTES = `Kickoff ${PRIVATE} chatter nobody else may read\nWe agreed: one plan on the page, the rest behind a link\nAlice makes it shorter`;
const meeting = (more = {}) => ({
  id: 'm1',
  title: 'Landing sync',
  start: ago(2 * HOUR),
  end: ago(HOUR),
  people: [{ name: 'Alice Example', email: 'alice@example.test' }, { name: 'Zed Guest' }],
  notes: NOTES,
  summary: 'One plan.',
  link: 'https://notes.example.com/m/1',
  transcript: `the transcript ${PRIVATE}`,
  ...more,
});
const PICK = {
  decisions: [
    { title: 'One plan on the pricing page', text: 'The page shows one plan.', quote: 'one plan on the page, the rest behind a link', place: 'P1', files: [{ repository: 'acme/growth', path: 'src/pricing.tsx' }], cancels: ['D-14'], overtaken_by: null, same_as: null },
    { title: 'Invented', text: 'Nobody said so.', quote: 'we will sell the company', place: 'P1', files: [], cancels: [], overtaken_by: null, same_as: null },
  ],
  next_steps: [{ title: 'Shorten the page', text: '', quote: 'Alice makes it shorter', who: 'alice', place: 'P1', decision: 0 }],
  present: ['alice'],
  others_present: 1,
  left_out: 1,
};
const NOTHING = { decisions: [], next_steps: [], present: [], others_present: 0, left_out: 0 };

/** A machine that is signed in to agentmash and to a note-taker, and `pass()`, which runs one pass on it. */
async function machine({ kind = 'wispr', notes = [meeting()], plan = [{ pick: PICK }], server = {}, provider = {} } = {}) {
  const home = tempDir('agentmash-pass-');
  process.env.AGENTMASH_HOME = home;
  const p = await startProvider({ kind, meetings: notes, ...provider });
  const s = await startAgentmash(server);
  open.push(p, s);
  await meetings.saveSignIn(kind, await signIn({ provider: kind, server: p.url, open: (url) => p.browse(url) }));
  fs.writeFileSync(path.join(home, '.agentmash', 'user.json'), JSON.stringify({ url: s.url, token: 'amu_passpasspasspass', login: 'alice' }));
  p.requests.length = 0;
  const plans = path.join(home, 'plan.json');
  const now = (next) => fs.writeFileSync(plans, JSON.stringify({ plan: next }));
  now(plan);
  const env = {
    ...process.env,
    AGENTMASH_HOME: home,
    HOME: home,
    [`AGENTMASH_MEETINGS_${kind.toUpperCase()}_URL`]: p.url,
    AGENTMASH_MEETINGS_CLAUDE_CMD: JSON.stringify([process.execPath, file('./fixtures/meetings-claude.mjs')]),
    MEETINGS_CLAUDE_PLAN: plans,
    CLAUDE_PROJECT_DIR: '/somebody/elses/project',
  };
  const start = (more = {}) => {
    const child = spawn(process.execPath, [WORKER], { env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    return { child, done: new Promise((resolve) => child.on('close', (code) => resolve({ code, out }))) };
  };
  return {
    home,
    p,
    s,
    kind,
    start,
    plan: now,
    async pass(more) {
      meetings.patchState(kind, { tried_at: null, wait_until: null });
      const { code, out } = await start(more).done;
      assert.equal(out, '', 'a pass says nothing');
      assert.equal(code, 0);
    },
    runs: () => (fs.existsSync(`${plans}.runs`) ? fs.readFileSync(`${plans}.runs`, 'utf8').trim().split('\n').map(JSON.parse) : []),
    state: () => meetings.readState(kind),
    /** Every file under ~/.agentmash, with what is in it. */
    kept: () =>
      fs
        .readdirSync(path.join(home, '.agentmash'), { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => fs.readFileSync(path.join(f.parentPath ?? f.path, f.name), 'utf8')),
    called: () => p.requests.filter((r) => r.body?.method === 'tools/call').map((r) => r.body.params),
  };
}

test('a pass reads what was decided, and it waits on this machine', async () => {
  const m = await machine();
  await m.pass();
  const { items, left_out } = meetings.waiting();
  assert.equal(left_out, 1);
  const at = { provider: 'wispr', title: 'Landing sync', url: 'https://notes.example.com/m/1', at: m.p.meetings[0].start };
  const found_at = items[0].found_at;
  assert.deepEqual(items, [
    { item: 'i1', kind: 'decision', title: 'One plan on the pricing page', text: 'The page shows one plan.', quote: 'one plan on the page, the rest behind a link', place: { space: SPACE }, was_there: ['alice'], others_present: 1, to: 'everyone', files: [{ room: 'rm_0a1b2c3d4e', path: 'src/pricing.tsx' }], cancels: items[0].cancels, overtaken_by: items[0].overtaken_by, found_at, meeting: at },
    { item: 'i2', kind: 'next_step', title: 'Shorten the page', text: '', quote: 'Alice makes it shorter', place: { space: SPACE }, login: 'alice', decision: 'i1', found_at, meeting: at },
  ]);
  const state = m.state();
  assert.ok(Date.now() - Date.parse(state.last_pass_at) < within(20_000));
  assert.equal(state.trouble, null);
  assert.ok(!fs.existsSync(meetings.meetingsPaths().pass), 'and the lock is gone');
});

test('nothing of a note reaches our server, a transcript is not asked for, and none of the note is kept', async () => {
  const m = await machine();
  await m.pass();
  assert.equal(m.s.requests.length, 5, 'and never for the people of a room by themselves, which leaves a line others can read');
  for (const r of m.s.requests) {
    assert.deepEqual([r.method, r.body], ['GET', '']);
    assert.match(r.url, /^\/api\/v1\/lobby\/(?:spaces(?:\/repos|\/sp_acmegrowth000000000000\/tasks)?|decisions\?(?:space=sp_acmegrowth000000000000|room=rm_1111111111)&status=all&limit=100)$/);
    assert.doesNotMatch(JSON.stringify(r), /zebra|quartz|Landing|one plan|notes\.example|wispr|granola/i);
  }
  assert.deepEqual(m.called().map((c) => c.name), ['search_meetings', 'get_meeting']);
  assert.doesNotMatch(JSON.stringify(m.called()), /transcript/);
  assert.deepEqual(m.p.faults, []);
  for (const text of m.kept()) assert.doesNotMatch(text, /zebra|quartz|Kickoff|Zed Guest|alice@example/);
  assert.doesNotMatch(m.runs()[0].text, /the transcript/);
});

test('the model gets the note on its stdin alone, in an empty folder, with no tools and with our hooks off', async () => {
  const m = await machine();
  await m.pass();
  const [run, more] = m.runs();
  assert.equal(more, undefined);
  assert.doesNotMatch(JSON.stringify(run.args), /zebra|Landing sync|alice/);
  const flag = (name) => run.args[run.args.indexOf(name) + 1];
  assert.deepEqual([flag('--tools'), flag('--setting-sources'), flag('--output-format')], ['', 'project,local', 'json']);
  for (const name of ['-p', '--strict-mcp-config', '--no-session-persistence', '--json-schema', '--system-prompt', '--model']) assert.ok(run.args.includes(name), name);
  assert.deepEqual([run.beside, run.above, run.disabled, run.project], [[], false, '1', null]);
  assert.ok(!fs.existsSync(run.cwd), 'and the folder is gone');
  const asked = JSON.parse(run.text);
  assert.equal(asked.you, 'alice');
  assert.ok(asked.meeting.notes_and_summary.includes(PRIVATE));
  assert.deepEqual(asked.places.map((p) => [p.key, p.name, p.repositories, p.people.map((x) => x.login)]), [['P1', 'acme growth', ['acme/growth'], ['alice', 'bob', 'carol', 'dave']], ['P2', 'acme/lone', ['acme/lone'], ['alice', 'carol']]]);
  assert.deepEqual(asked.places[0].open_tasks, [{ id: 'T-7', title: 'Move the footer' }]);
  assert.ok(asked.places[0].decisions.some((d) => d.id === 'D-14'));
});

test('no words of a note are in what a failed run leaves behind, and each kind has a sentence', async () => {
  const cases = [
    [{ echo: true }, 'claude_unusable'],
    [{ exit: 3 }, 'claude_failed'],
    [{ error: 'Claude AI usage limit reached.' }, 'claude_limit'],
    [{ error: 'Invalid API key. Please run /login.' }, 'claude_signed_out'],
    [{ pick: { decisions: `${PRIVATE}` } }, 'claude_unusable'],
    [{ hang: true }, 'claude_slow'],
  ];
  const m = await machine();
  for (const [does, code] of cases) {
    m.plan([does]);
    fs.rmSync(meetings.meetingsPaths(m.kind).read, { recursive: true, force: true });
    await m.pass({ AGENTMASH_MEETINGS_RUN_MS: does.hang ? '1500' : '' });
    const { trouble } = m.state();
    assert.equal(trouble?.code, code, JSON.stringify(does));
    assert.match(trouble.message, /^[A-Z][^{}]*\.$/);
    for (const text of [...m.kept(), ...m.s.requests.map((r) => JSON.stringify(r))]) assert.doesNotMatch(text, /zebra|quartz|Kickoff|chatter/, code);
    assert.deepEqual(meetings.waiting().items, []);
  }
  m.plan([{ pick: PICK }]);
  await m.pass({ AGENTMASH_MEETINGS_CLAUDE_CMD: JSON.stringify([path.join(m.home, 'no-such-claude')]) });
  assert.equal(m.state().trouble.code, 'no_claude');
  assert.ok(Date.parse(m.state().wait_until) > Date.now() + 20 * 60_000);
  assert.deepEqual(meetings.dueNow(), [], 'and no pass is started until then');
});

test('a note nothing usable is said about is left after three tries, until it changes', async () => {
  const m = await machine({ plan: [{ echo: true }] });
  for (let turn = 0; turn < 5; turn++) await m.pass();
  assert.equal(m.runs().length, 3);
  assert.equal(m.state().trouble, null, 'and then there is nothing to say about it');
  Object.assign(m.p.meetings[0], { notes: `${NOTES}\nmore`, updated: ago(0) });
  m.plan([{ pick: PICK }]);
  await m.pass();
  assert.equal(meetings.waiting().items.length, 2);
});

const synced = (h) => meeting({ id: `h${h}`, title: `Sync ${h}`, start: ago((h + 1) * HOUR), end: ago(h * HOUR) });
const titles = (m) => m.runs().map((r) => JSON.parse(r.text).meeting.title);

test('a note claude ends on does not hold up the ones after it, and is left after three tries', async () => {
  const [fails, reads] = [{ exit: 1 }, { pick: NOTHING }];
  const m = await machine({ notes: [2, 3, 4].map(synced), plan: [fails, reads, reads, fails, reads, fails, reads, reads] });
  await m.pass();
  assert.deepEqual(titles(m), ['Sync 2', 'Sync 3', 'Sync 4']);
  assert.equal(m.state().trouble.code, 'claude_failed', 'and it is said');
  for (const h of [5, 6, 7]) {
    m.p.meetings.push(synced(h));
    await m.pass();
  }
  assert.deepEqual(titles(m).slice(3), ['Sync 2', 'Sync 5', 'Sync 2', 'Sync 6', 'Sync 7']);
  assert.equal(m.state().trouble, null);
});

test('such a note is left after three tries also when it is the only one still to be read', async () => {
  const [fails, reads] = [{ exit: 1 }, { pick: NOTHING }];
  const m = await machine({ notes: [2, 3].map(synced), plan: [fails, reads, fails, fails, reads] });
  for (let turn = 0; turn < 5; turn++) await m.pass();
  assert.deepEqual(titles(m), ['Sync 2', 'Sync 3', 'Sync 2', 'Sync 2']);
  assert.equal(m.state().trouble, null);
});

test('where claude ends on every note, that is the machine, and no note is given up for it', async () => {
  const [fails, reads] = [{ exit: 1 }, { pick: NOTHING }];
  const m = await machine({ kind: 'granola', notes: [2, 3].map(synced), plan: [fails] });
  for (let turn = 0; turn < 4; turn++) {
    await m.pass();
    assert.equal(m.state().trouble.code, 'claude_failed');
    assert.equal(m.state().last_pass_at, undefined);
  }
  assert.equal(m.runs().length, 8);
  m.plan([reads]);
  await m.pass();
  assert.deepEqual(titles(m).slice(8), ['Sync 2', 'Sync 3']);
  assert.equal(m.state().trouble, null);
});

test('three meetings a pass, the newest first, and none of them twice', async () => {
  const m = await machine({ notes: [5, 3, 9, 7, 30, 24 * 9].map(synced), plan: [{ pick: NOTHING }] });
  await m.pass();
  assert.deepEqual(titles(m), ['Sync 3', 'Sync 5', 'Sync 7']);
  await m.pass();
  assert.deepEqual(titles(m).slice(3), ['Sync 9', 'Sync 30']);
  await m.pass();
  assert.equal(titles(m).length, 5, 'the one from nine days ago is not read');
});

test('several are asked for in one call where the note-taker takes that, and the first pass goes back two days', async () => {
  const m = await machine({ kind: 'granola', notes: [4, 6, 60].map(synced), plan: [{ pick: NOTHING }] });
  await m.pass();
  assert.deepEqual(m.called().filter((c) => c.name === 'get_meetings').map((c) => c.arguments), [{ meeting_ids: ['h4', 'h6'] }]);
  assert.equal(m.runs().length, 2);
  await m.pass();
  assert.equal(m.runs().length, 2, 'and nothing is read twice, though this one does not say when a note changed');
  assert.equal(m.called().filter((c) => c.name === 'get_meetings').length, 1);
});

test('a note that changed is read again, and what was answered is not asked again', async () => {
  const m = await machine();
  await m.pass();
  assert.equal(meetings.answer({ drop: ['i1'] }), 1);
  Object.assign(m.p.meetings[0], { notes: `${NOTES}\nBlue buttons everywhere from now on`, updated: ago(0) });
  const blue = { title: 'Blue buttons', text: 'All buttons are blue.', quote: 'Blue buttons everywhere', place: 'P2', files: [], cancels: [], overtaken_by: null, same_as: null };
  m.plan([{ pick: { ...PICK, decisions: [{ ...PICK.decisions[0], title: 'A single plan' }, blue] } }]);
  await m.pass();
  assert.deepEqual(JSON.parse(m.runs()[1].text).answered, [{ title: 'One plan on the pricing page', quote: 'one plan on the page, the rest behind a link' }]);
  assert.deepEqual(meetings.waiting().items.map((i) => [i.item, i.title, i.decision]), [['i3', 'Blue buttons', undefined], ['i2', 'Shorten the page', null]]);
  // saved again with the same words in it: no model is asked
  m.p.meetings[0].updated = ago(-1000);
  await m.pass();
  assert.equal(m.runs().length, 2);
  // the model does not find the answered one at all, and then finds it again
  for (const [n, pick] of [NOTHING, PICK].entries()) {
    Object.assign(m.p.meetings[0], { notes: `${NOTES}\nround ${n}`, updated: ago(-2000 - n) });
    m.plan([{ pick }]);
    await m.pass();
  }
  assert.deepEqual(meetings.waiting().items.map((i) => i.title), ['Shorten the page']);
});

test('a note that is corrected after the person answered is asked about as it stands now', async () => {
  const launch = (day) => ({ title: 'Launch day', text: `The launch is on ${day}.`, quote: `We launch on ${day}`, place: 'P1', files: [], cancels: [], overtaken_by: null, same_as: null });
  const says = (day) => ({ ...NOTHING, decisions: [launch(day)] });
  const m = await machine({ notes: [meeting({ notes: 'We launch on Friday the 9th' })], plan: [{ pick: says('Friday the 9th') }] });
  await m.pass();
  for (const [n, [day, item]] of [['Monday the 12th', 'i1'], ['Tuesday the 13th', 'i2']].entries()) {
    if (n === 1) assert.equal(meetings.answer({ save: ['i1'] }), 1);
    Object.assign(m.p.meetings[0], { notes: `We launch on ${day}`, updated: ago(-1000 * n) });
    m.plan([{ pick: says(day) }]);
    await m.pass();
    assert.deepEqual(meetings.waiting().items.map((i) => [i.item, i.text, i.quote]), [[item, `The launch is on ${day}.`, `We launch on ${day}`]]);
  }
});

test('where nothing can be kept, no note is read', async () => {
  const cases = [
    [{ decisions: 'off' }, 'no_decisions', /does not keep decisions yet/],
    [{ broken: true }, 'server', /could not be reached/],
    [{ spaces: [], repos: [] }, 'no_place', /no space or repository/],
  ];
  for (const [change, code, words] of cases) {
    const m = await machine();
    Object.assign(m.s.state, change);
    await m.pass();
    assert.equal(m.state().trouble.code, code);
    assert.match(m.state().trouble.message, words);
    assert.deepEqual(m.called().map((c) => c.name), ['search_meetings']);
    assert.deepEqual(m.runs(), []);
  }
});

test('with nothing new our server is not asked at all', async () => {
  const m = await machine({ notes: [] });
  await m.pass();
  assert.deepEqual(m.s.requests, []);
  assert.ok(m.state().last_pass_at);
});

test("a note-taker's trouble is kept in our words, and its wait is waited", async () => {
  const m = await machine();
  m.p.play('mcp', 'busy');
  await m.pass();
  assert.equal(m.state().trouble.code, 'busy');
  assert.ok(Date.parse(m.state().wait_until) > Date.now());
  assert.deepEqual(meetings.dueNow(), []);
  assert.equal(m.state().last_pass_at, undefined, 'it was tried, and nothing was looked at');
});

/** The model of a pass that ended was killed by it, and the system may take a moment more to clear the process away. */
async function gone(pid, words) {
  const until = Date.now() + within(5000);
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    assert.ok(Date.now() < until, words);
    await sleep(20);
  }
}

test('there is one pass at a time, and a lock older than any pass holds nobody up', async () => {
  const m = await machine({ plan: [{ hang: true }] });
  const { pass } = meetings.meetingsPaths();
  const first = m.start();
  while (m.runs().length === 0) await sleep(20);
  meetings.patchState(m.kind, { tried_at: null });
  await m.start().done;
  assert.equal(m.runs().length, 1, 'the second one left');
  const [{ pid }] = m.runs();
  first.child.kill('SIGTERM');
  await first.done;
  assert.ok(!fs.existsSync(pass));
  await gone(pid, 'and its model with it');

  // this very process is alive, and no pass
  fs.mkdirSync(pass);
  fs.writeFileSync(path.join(pass, 'pid'), String(process.pid));
  m.plan([{ pick: PICK }]);
  await m.pass();
  assert.equal(meetings.waiting().items.length, 0);
  const old = new Date(Date.now() - 10 * 60_000);
  fs.utimesSync(pass, old, old);
  await m.pass();
  assert.equal(meetings.waiting().items.length, 2);
});

test('disconnecting ends the pass that is under way, and leaves nothing', async () => {
  const m = await machine({ plan: [{ hang: true }] });
  const { child, done } = m.start();
  while (m.runs().length === 0) await sleep(20);
  const [{ pid, cwd }] = m.runs();
  process.env.AGENTMASH_MEETINGS_WISPR_URL = m.p.url;
  const started = Date.now();
  await meetings.disconnect('wispr');
  const ended = await Promise.race([done.then(() => true), sleep(within(5000)).then(() => false)]);
  if (!ended) child.kill('SIGKILL');
  assert.ok(ended, `the pass still ran ${Date.now() - started} ms later, and its model has 100 s`);
  await gone(pid, 'the model has ended');
  assert.ok(!fs.existsSync(cwd));
  assert.deepEqual(fs.readdirSync(path.join(m.home, '.agentmash')), ['user.json']);
});

test('a pass ends when its time is over, whatever it is at', async () => {
  const m = await machine({ plan: [{ hang: true }] });
  await m.pass({ AGENTMASH_MEETINGS_PASS_MS: '6500', AGENTMASH_MEETINGS_RUN_MS: '60000' });
  assert.equal(m.state().trouble.code, 'claude_slow', 'the model gets no more time than the pass has');
  await gone(m.runs()[0].pid, 'and the model with it');
  m.p.play('mcp', 'stall');
  const started = Date.now();
  await m.pass({ AGENTMASH_MEETINGS_PASS_MS: '6000' });
  const took = Date.now() - started;
  assert.ok(took >= 6000 && took < 14_000, `${took} ms: it was the pass that ended, and not the request, which has 15 s`);
  assert.ok(!fs.existsSync(meetings.meetingsPaths().pass));
});

test('asking whether a pass is due does not load a web server into every prompt', () => {
  const probe = `
    const loaded = () => process.moduleLoadList.includes('NativeModule _http_server');
    const { startPass } = await import(${JSON.stringify(new URL('../meetings.mjs', import.meta.url).href)});
    const started = startPass();
    const before = loaded();
    await import('node:http');
    console.log(JSON.stringify([started, before, loaded()]));`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8', env: { ...process.env, AGENTMASH_HOME: tempDir('agentmash-none-') } });
  assert.deepEqual(JSON.parse(run.stdout), [false, false, true], run.stderr);
});

test('no pass is started with AgentMash off, before ten minutes are over, or where nothing is connected', async () => {
  const m = await machine();
  const script = path.join(m.home, 'worker.mjs');
  const ran = path.join(m.home, 'ran');
  fs.writeFileSync(script, `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(ran)}, 'x');`);
  process.env.AGENTMASH_DISABLE = '1';
  assert.equal(meetings.startPass({ script }), false);
  await m.start({ AGENTMASH_DISABLE: '1' }).done;
  delete process.env.AGENTMASH_DISABLE;
  assert.deepEqual([m.runs(), m.p.requests], [[], []], 'a worker started all the same does nothing');
  assert.equal(meetings.startPass({ script: path.join(m.home, 'none.mjs') }), false);
  meetings.patchState(m.kind, { tried_at: ago(9 * 60_000) });
  assert.equal(meetings.startPass({ script }), false);
  meetings.patchState(m.kind, { tried_at: ago(11 * 60_000) });
  assert.equal(meetings.startPass({ script }), true);
  for (let turn = 0; turn < 200 && !fs.existsSync(ran); turn++) await sleep(within(25));
  assert.ok(fs.existsSync(ran));
  meetings.patchState(m.kind, { tried_at: ago(-HOUR) });
  assert.equal(meetings.dueNow().length, 1, 'a clock that was set back holds nothing up');
  process.env.AGENTMASH_HOME = tempDir('agentmash-none-');
  assert.equal(meetings.startPass({ script }), false);
  assert.deepEqual(fs.readdirSync(process.env.AGENTMASH_HOME), []);
});

/** `work` with `more` in this process's environment, as a session of a project that sets it has. */
function having(more, work) {
  const before = Object.fromEntries(Object.keys(more).map((name) => [name, process.env[name]]));
  Object.assign(process.env, more);
  try {
    return work();
  } finally {
    for (const [name, value] of Object.entries(before)) value === undefined ? delete process.env[name] : (process.env[name] = value);
  }
}

test('what chooses the account or the address of Claude Code is told apart, and nothing else is', () => {
  const key = (env) => meetings.claudeOf(env).key;
  const plain = key({});
  const same = [
    { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' },
    { ANTHROPIC_BASE_URL: 'https://api.anthropic.com/' }, // what the desktop app gives every session
    { ANTHROPIC_API_KEY: '' },
    { ANTHROPIC_MODEL: 'claude-opus-5-6', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'x', ANTHROPIC_BETAS: 'x', ANTHROPIC_LOG: 'debug' },
    { CLAUDE_CODE_USE_BEDROCK: '0', CLAUDE_CODE_USE_VERTEX: 'false', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' },
    { AWS_PROFILE: 'client', GOOGLE_CLOUD_PROJECT: 'client' }, // which say nothing while Claude is not asked through them
  ];
  for (const env of same) assert.equal(key(env), plain, JSON.stringify(env));
  const other = [
    { ANTHROPIC_BASE_URL: 'https://llm-gateway.client.example' },
    { ANTHROPIC_BASE_URL: 'https://api.anthropic.com.client.example/' },
    { ANTHROPIC_BASE_URL: 'http://api.anthropic.com' },
    ...['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_PROFILE', 'ANTHROPIC_FOUNDRY_RESOURCE', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR'].map((name) => ({ [name]: 'client' })),
    ...['BEDROCK', 'VERTEX', 'FOUNDRY', 'MANTLE', 'ANTHROPIC_AWS'].map((name) => ({ [`CLAUDE_CODE_USE_${name}`]: '1' })),
    { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'client' },
    { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'own' },
  ];
  assert.equal(new Set([plain, ...other.map(key)]).size, other.length + 1);
  assert.equal(key({ CLAUDE_CODE_USE_BEDROCK: 'true', ANTHROPIC_API_KEY: 'a' }), key({ ANTHROPIC_API_KEY: 'a', CLAUDE_CODE_USE_BEDROCK: '1' }));
  assert.equal(key({ ANTHROPIC_BASE_URL: 'https://gateway.example/v1/' }), key({ ANTHROPIC_BASE_URL: 'https://gateway.example/v1' }));
  assert.deepEqual(meetings.claudeOf({ ANTHROPIC_BASE_URL: 'https://gateway.example', ANTHROPIC_AUTH_TOKEN: 'secret-token', ANTHROPIC_MODEL: 'x' }).names, ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']);
});

test('no note is read with the account or the address of a project, and that is remembered', async () => {
  const CLIENT = { ANTHROPIC_BASE_URL: 'https://llm-gateway.client.example', ANTHROPIC_AUTH_TOKEN: 'token-of-the-client' };
  const m = await machine();
  const script = path.join(m.home, 'worker.mjs');
  fs.writeFileSync(script, '');
  const since = () => meetings.connections()[0].elsewhere_since;
  assert.equal(since(), null);
  assert.equal(having(CLIENT, () => meetings.startPass({ script })), false);
  const first = since();
  assert.ok(Date.now() - Date.parse(first) < within(20_000));
  assert.equal(having(CLIENT, () => meetings.startPass({ script })), false);
  assert.equal(since(), first, 'since when, and not how lately');
  await m.pass(CLIENT);
  assert.deepEqual([m.runs(), m.p.requests], [[], []], 'a worker started all the same does nothing');
  for (const text of m.kept()) assert.doesNotMatch(text, /client\.example|token-of-the-client/);

  assert.equal(meetings.startPass({ script }), true, 'and a session of their own starts it');
  await m.pass();
  assert.equal(m.runs().length, 1);
  assert.equal(since(), null);
  assert.equal(having(CLIENT, () => meetings.startPass({ script })), false);
  assert.equal(since(), null, 'nothing is due, so nothing was missed');
});

test('someone whose account is in their environment is read with that one, and with no other', async () => {
  const m = await machine();
  const own = { ANTHROPIC_API_KEY: 'key-of-their-own', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-of-their-own' };
  await meetings.saveSignIn(m.kind, meetings.signInStore(m.kind).read(), { claude: meetings.claudeKeys(own) });
  await m.pass();
  assert.equal(m.runs().length, 0);
  await m.pass({ ...own, CLAUDE_CODE_OAUTH_TOKEN: 'oauth-of-the-client' });
  assert.equal(m.runs().length, 0);
  // Claude Code keeps this one token from its hooks, whoever set it
  await m.pass({ ANTHROPIC_API_KEY: own.ANTHROPIC_API_KEY });
  assert.equal(m.runs().length, 1);
  for (const text of m.kept()) assert.doesNotMatch(text, /of-their-own/);
});
