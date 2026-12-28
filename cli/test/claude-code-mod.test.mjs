// The agentmash mod's own logic, under node's test runner: how it finds the
// sign-in and the room, what it says, and the trees it draws. The mod's hooks
// themselves are tested inside Claude Code by `claude plugin test` (the files
// in the mod's test/ folder); that last test here runs them when
// AGENTMASH_CLAUDE_BIN names a Claude Code to run them with (2.1.330 or later).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connect, fetchImpact, fetchLobby, fetchShared, findCheckout, findRoom, readSignIn, sendAsk } from '../plugins/claude-code/marketplace/plugins/agentmash/hooks/mod/connection.mjs';
import * as words from '../plugins/claude-code/marketplace/plugins/agentmash/hooks/mod/words.mjs';
import { buildReceipt } from '../../hooks/lib.mjs';
import { cabinetUrl } from '../../hooks/mcp_render.mjs';
import { drawBand, drawPane } from '../plugins/claude-code/marketplace/plugins/agentmash/hooks/mod/draw.mjs';
import * as view from '../plugins/claude-code/marketplace/plugins/agentmash/hooks/mod/view.mjs';
import { tempDir } from './fixtures/tmp.mjs';

const MOD = fileURLToPath(new URL('../plugins/claude-code/marketplace/plugins/agentmash', import.meta.url));
const SERVER = 'https://agentmash.test';

/** An io over a map of files and a function answering requests: what register.mjs builds from `$`. */
function io(files, answer = () => ({ status: 0, ok: false, text: '' })) {
  const asked = [];
  return {
    asked,
    read: async (p) => (Object.hasOwn(files, p) ? files[p] : null),
    fetch: async (url, init) => {
      asked.push({ url, init });
      return answer(url, init);
    },
  };
}
const ok = (value, status = 200) => ({ status, ok: status < 300, text: JSON.stringify(value) });
const signedIn = { '/h/.agentmash/user.json': JSON.stringify({ url: `${SERVER}/`, token: 'amu_x', login: 'bob' }) };
const checkout = { '/w/app/.git/config': '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://github.com/Acme/App.git\n' };

test('the sign-in is the one login keeps, and anything else is signed out', async () => {
  assert.deepEqual(await readSignIn(io(signedIn), '/h'), { url: SERVER, token: 'amu_x', login: 'bob' });
  assert.equal(await readSignIn(io({ '/h/.agentmash/user.json': '{"url":"x","token":"amp_personal"}' }), '/h'), null, 'only a machine sign-in');
  assert.equal(await readSignIn(io({ '/h/.agentmash/user.json': 'not json' }), '/h'), null);
  assert.deepEqual(await connect(io({}), { agentmashHome: '/h', cwd: '/w/app' }), { kind: 'signed_out' });
});

test('the checkout is found from a subfolder and from a worktree, by its GitHub origin', async () => {
  assert.deepEqual(await findCheckout(io(checkout), '/w/app/src/api'), { top: '/w/app', repo: 'acme/app' });
  const worktree = {
    '/w/wt/.git': 'gitdir: /w/app/.git/worktrees/wt\n',
    '/w/app/.git/worktrees/wt/commondir': '../..\n',
    '/w/app/.git/worktrees/wt/../../config': checkout['/w/app/.git/config'],
  };
  assert.deepEqual(await findCheckout(io(worktree), '/w/wt'), { top: '/w/wt', repo: 'acme/app' });
  assert.equal(await findCheckout(io({}), '/nowhere/at/all'), null);
  assert.deepEqual(await findCheckout(io({ '/w/x/.git/config': '[remote "origin"]\n\turl = git@gitlab.com:a/b.git\n' }), '/w/x'), { top: '/w/x', repo: null });
});

test("the room is the hooks' remembered lookup, else one lookup of our own, and each failure has its own kind", async () => {
  const signIn = { url: SERVER, token: 'amu_x', login: 'bob' };
  const co = { top: '/w/app', repo: 'acme/app' };
  const remembered = { '/h/.agentmash/rooms.json': JSON.stringify({ [`${SERVER}|acme/app`]: { ref: 'rm_cached', at: 1 } }) };
  const cached = io(remembered);
  assert.deepEqual(await findRoom(cached, { agentmashHome: '/h', signIn, checkout: co }), { kind: 'ok', ref: 'rm_cached', repo: 'acme/app' });
  assert.equal(cached.asked.length, 0, 'nothing asked when the hooks remember it');

  const own = io({ '/w/app/.claude/agentmash/config.json': JSON.stringify({ url: SERVER, room: 'mash_key', room_ref: 'rm_own' }) });
  assert.equal((await findRoom(own, { agentmashHome: '/h', signIn, checkout: co })).ref, 'rm_own', "a repository's own install");

  const looked = io({}, () => ok({ room_ref: 'rm_looked' }));
  assert.equal((await findRoom(looked, { agentmashHome: '/h', signIn, checkout: co })).ref, 'rm_looked');
  assert.equal(looked.asked[0].url, `${SERVER}/api/lookup?repo=acme%2Fapp`);
  assert.equal(looked.asked[0].init.headers['x-agentmash-user'], 'amu_x');

  const kind = async (answer) => (await findRoom(io({}, () => answer), { agentmashHome: '/h', signIn, checkout: co })).kind;
  assert.equal(await kind({ status: 0, ok: false, text: '' }), 'unreachable');
  assert.equal(await kind(ok({ error: 'down' }, 503)), 'unreachable');
  assert.equal(await kind(ok({ code: 'reauth' }, 401)), 'paused');
  assert.equal(await kind(ok({ code: 'not_connected' }, 404)), 'not_connected');
});

test('every request is the right route with the right credential, and impact tells "not counted" from "nothing yet"', async () => {
  const conn = { kind: 'ok', url: SERVER, token: 'amu_x', ref: 'rm_1' };
  const lobby = io({}, () => ok({ developers: [] }));
  assert.equal((await fetchLobby(lobby, conn, { now: 5 })).kind, 'ok');
  assert.deepEqual(lobby.asked[0].init.headers, { 'content-type': 'application/json', 'x-agentmash-room': 'rm_1', 'x-agentmash-user': 'amu_x' });

  const impact = io({}, () => ok({ error: 'not found', code: 'not_found' }, 404));
  assert.equal((await fetchImpact(impact, conn, { session: 'abc' })).kind, 'not_counted', "the route's absence: no impact on this server");
  assert.equal(impact.asked[0].init.headers.authorization, 'Bearer amu_x', 'a person credential, as the contract asks');
  assert.equal((await fetchImpact(io({}, () => ok({ code: 'session_not_found' }, 404)), conn, { session: 'abc' })).kind, 'nothing_yet');
  assert.equal((await fetchImpact(io({}), conn, { space: 'sp_x' })).kind, 'unreachable');

  const ask = io({}, () => ok({ id: 'm1' }, 201));
  assert.equal((await sendAsk(ask, conn, { to: 'alim', body: 'May my agent edit x?' })).kind, 'ok');
  assert.deepEqual(JSON.parse(ask.asked[0].init.body), { to: { user: 'alim', session_id: null }, body: 'May my agent edit x?', mode: 'suggest', scope: 'read_only' });
  assert.equal((await sendAsk(ask, { kind: 'signed_out' }, { to: 'alim', body: 'x' })).kind, 'signed_out');

});

const NOW = Date.parse('2026-12-03T15:00:00Z');
const snapshot = (overrides = {}) => ({
  you: 'bob',
  repo: 'acme/app',
  developers: [
    { name: 'zed', presence: 'active', is_you: false },
    { name: 'bob', presence: 'active', is_you: true },
    { name: 'Alim', presence: 'active', is_you: false },
    { name: 'dana', presence: 'idle', is_you: false },
  ],
  sessions: [
    { id: 's1', owner: 'bob', agent: 'claude-code', presence: 'active', intent: 'the private words of a prompt' },
    { id: 's2', owner: 'Alim', agent: 'codex', presence: 'active', intent: 'more words nobody may see' },
    { id: 's3', owner: 'zed', agent: 'cursor', presence: 'active' },
  ],
  activity: [
    { kind: 'edit', actor: 'zed', session_id: 's3', file_path: 'web/app.tsx', at: new Date(NOW - 30_000).toISOString() },
    { kind: 'edit', actor: 'Alim', session_id: 's2', file_path: 'src/api/auth.ts', at: new Date(NOW - 600_000).toISOString() },
  ],
  claims: [{ developer: 'Alim', paths: ['src/api'], expires_at: new Date(NOW + 3_600_000).toISOString() }],
  inbox: { waiting_for_you: 0 },
  ...overrides,
});

test('people are listed with the person asking first and everyone else by name, never by how recently they worked', () => {
  assert.deepEqual(view.people(snapshot()).map((p) => p.login), ['bob', 'Alim', 'dana', 'zed']);
  assert.equal(view.liveTeammates(snapshot()), 2);
  assert.equal(view.spinnerWords(snapshot()), ' · 2 teammates live');
  assert.equal(view.spinnerWords(snapshot({ developers: [{ name: 'bob', presence: 'active', is_you: true }] })), null, 'nothing while nobody else is live');
});

test("the pane never shows the words of anyone's prompt, and says empty and unreachable differently", () => {
  const { lines } = view.paneLines({ lobby: { kind: 'ok', data: snapshot() }, cabinet: 'https://agentmash.dev/app', now: NOW });
  const text = lines.map((l) => l.text).join('\n');
  assert.doesNotMatch(text, /private words|nobody may see/);
  assert.match(text, /Alim {2}Codex in src\/api\/auth\.ts/);
  assert.match(text, /Alim holds src\/api until \d\d:\d\d/);
  const empty = view.paneLines({ lobby: { kind: 'ok', data: snapshot({ developers: [{ name: 'bob', presence: 'active', is_you: true }], sessions: [], activity: [], claims: [] }) } });
  const unreachable = view.paneLines({ lobby: { kind: 'unreachable' } });
  assert.match(empty.lines.map((l) => l.text).join(' '), /You are the only one here so far\./);
  assert.match(unreachable.lines[0].text, /^We can't reach agentmash right now/);
  assert.equal(unreachable.link, null);
  for (const kind of ['signed_out', 'not_connected', 'paused', 'refused']) assert.doesNotMatch(view.troubleSentence(kind), /only one here|nobody/i, kind);
});

test('the pane has the newest three files shared with the person and how many there are, and nothing where there are none to speak of', async () => {
  const conn = { kind: 'ok', url: 'https://agentmash.test', token: 'amu_x', ref: 'rm_1' };
  const answers = (status, body) => {
    const asked = [];
    return { asked, read: async () => null, fetch: async (url, init) => (asked.push({ url, init }), { status, ok: status < 300, text: typeof body === 'string' ? body : JSON.stringify(body) }) };
  };
  const row = (title, more = {}) => ({ id: 'cx_1', title, sender: 'alim', ...more });
  const list = (items, next = null, source = 'live') => ({ received: { items, next }, source });
  const pane = (shared) => view.paneLines({ lobby: { kind: 'ok', data: snapshot() }, shared, now: NOW }).lines.map((l) => l.text).join('\n');

  const io = answers(200, list([row('one.md'), row('gone.md', { taken_back_at: '2026-12-03T10:00:00Z' }), row('quiet.md', { muted: true }), row('two.md\u202e\nbob  not his.md', { sender: 'dana' }), row('three.md'), row('four.md')]));
  const four = await fetchShared(io, conn, { now: NOW });
  assert.equal(io.asked[0].url, 'https://agentmash.test/api/v1/lobby/shared-context?room=rm_1&list=received&limit=100');
  assert.match(pane(four), /\nShared with you\nalim {2}one\.md\ndana {2}two\.mdbob {2}not his\.md\nalim {2}three\.md\n4 files in all\. npx agentmash context lists them\.$/);
  assert.match(pane(await fetchShared(answers(200, list(Array.from({ length: 100 }, (_, i) => row(`f${i}.md`)), 'cursor')), conn)), /\n100 or more files in all\./);
  const one = pane(await fetchShared(answers(200, list([row('x'.repeat(200))])), conn));
  assert.match(one, /\nalim {2}x{79}…$/);

  const without = pane(undefined);
  for (const [status, body, kind] of [
    [200, list([]), 'ok'],
    [404, { error: 'no such route', code: 'not_found' }, 'none'],
    [200, list([row('example.md')], null, 'stub'), 'none'],
    [500, '', 'unreachable'],
    [0, '', 'unreachable'],
    [403, { code: 'forbidden' }, 'refused'],
  ]) {
    const got = await fetchShared(answers(status, body), conn);
    assert.equal(got.kind, kind);
    assert.equal(pane(got), without, `${status} adds nothing, and says nothing of there being none`);
  }
  assert.equal((await fetchShared(answers(200, list([])), { kind: 'signed_out' })).kind, 'signed_out');
});

test('impact is only what the server counted, in the words every surface uses: an example says so, nothing settled is silence', () => {
  const totals = (t, source = 'live') => ({ kind: 'ok', data: { totals: { warnings: { active: 0, stale: 0, parallel: 0, recent: 0, nearby: 0 }, steered: 0, proceeded: 0, pending: 0, claims_made: 0, ...t }, warnings: [], source } });
  assert.equal(view.receipt(totals({})), null);
  assert.equal(view.sessionImpactSentence({ kind: 'not_counted' }), null);
  const two = totals({ warnings: { active: 1, stale: 0, parallel: 1, recent: 0, nearby: 0 }, steered: 2 });
  assert.equal(view.receipt(two).sentence, buildReceipt(two.data).split('\n')[0], "the hooks' own receipt sentence");
  assert.equal(view.receipt(totals({ warnings: { active: 2 }, steered: 2 }, 'stub')), null, "an example's numbers never happened: no receipt");
  const week = view.spaceImpactLines(totals({ warnings: { active: 3, recent: 2 }, steered: 3, proceeded: 2, agent_minutes: 1724, parallel_agent_minutes: 512 }));
  assert.deepEqual(week, ['This week agentmash showed 5 warnings before edits: agents steered away 3 times and went ahead twice.', '1,724 agent-minutes, 512 of them with two or more agents at once.']);
  const stubbed = view.impactText({ lobby: { kind: 'ok' }, impactSession: totals({ warnings: { parallel: 1 }, steered: 1 }, 'stub') });
  assert.ok(stubbed.startsWith(words.STUB_LEAD), 'an example says it is one, first');
  assert.equal(view.impactText({ lobby: { kind: 'ok' }, impactSession: { kind: 'not_counted' } }), 'This agentmash server does not count impact yet, so there are no numbers to show.');
  for (const s of [view.receipt(two).sentence, ...week]) assert.doesNotMatch(s, /token|saved|\$|hour|moved to another file|side by side/i, 'never tokens, money or time saved, and no words of our own');
});

test("the mod's copies of the shared words say exactly what the hooks' and the renderers' originals say", () => {
  const answers = [
    { totals: { steered: 2, proceeded: 0 }, warnings: [{ level: 'parallel', path: 'src/a.ts', outcome: 'steered', other: { login: 'alim', tool: 'codex' } }, { level: 'active', path: 'src/b.ts', outcome: 'steered', other: { login: 'alim', tool: 'codex' } }] },
    { totals: { steered: 1, proceeded: 2, routed_around_claims: 1 }, warnings: [{ level: 'recent', path: 'x', outcome: 'proceeded', other: { login: 'bob', tool: 'claude-code' } }, { level: 'stale', path: 'y', outcome: 'steered', other: null }, { level: 'nearby', path: 'z', outcome: 'proceeded', other: { login: 'dana', tool: 'cursor' } }, { level: 'active', path: 'w', outcome: 'pending' }] },
    { totals: { steered: 0, proceeded: 1 }, warnings: [{ level: 'active', path: 'q', outcome: 'proceeded', other: { login: 'me', tool: 'codex' } }] },
    { totals: { steered: 5, proceeded: 0 }, warnings: Array.from({ length: 5 }, (_, i) => ({ level: 'parallel', path: `f${i}`, outcome: 'steered', other: { login: `p${i}`, tool: 'other' } })) },
    { totals: { steered: 0, proceeded: 0 }, warnings: [] },
  ];
  for (const a of answers) {
    assert.equal(words.buildReceipt(a), buildReceipt(a));
    assert.equal(words.buildReceipt(a, { you: 'me' }), buildReceipt(a, { you: 'me' }));
  }
  for (const [server, space, page] of [
    ['https://agentmash.dev', { id: 'sp_0123456789abcdefghijkl' }, null],
    ['https://agentmash.dev/', { id: 'sp_0123456789abcdefghijkl' }, 'tasks'],
    ['https://agentmash.dev', { id: 'sp_0123456789abcdefghijkl' }, 'tasks/T-12'],
    ['http://127.0.0.1:4747', null, null],
    ['https://agentmash.dev', { id: 'not a space' }, 'chat'],
  ]) {
    assert.equal(words.cabinetUrl(server, space, page), cabinetUrl(server, space, page));
  }
  assert.equal(words.cabinetUrl('https://agentmash.dev', { id: 'sp_0123456789abcdefghijkl' }), 'https://agentmash.dev/app/s/sp_0123456789abcdefghijkl');
});

test('the band has news only about files this session touched, each said once by its key', () => {
  assert.equal(view.news(snapshot(), { touched: ['README.md'] }), null);
  const hit = view.news(snapshot(), { touched: ['src/api/auth.ts'] });
  assert.match(hit.text, /^Alim's Codex is in src\/api\/auth\.ts, claimed until \d\d:\d\d\.$/);
  assert.equal(hit.key, 'in:Alim:codex:src/api/auth.ts');
  const claimOnly = view.news(snapshot({ sessions: [] }), { touched: ['src/api/users.ts'] });
  assert.match(claimOnly.text, /^Alim claimed src\/api until \d\d:\d\d, which covers src\/api\/users\.ts\.$/);
  assert.match(view.news(snapshot({ inbox: { waiting_for_you: 1 } }), { touched: [], waitingBefore: 0 }).text, /^One request from a teammate waits for you\./);
});

test('the hold is for ACTIVE COLLISION, or PARALLEL EDIT on a claimed file, with someone to name', () => {
  const d = { path: 'src/a.ts', level: 'active', login: 'alim', tool: 'codex', claimed: false };
  assert.equal(view.holdsFor(d), true);
  assert.equal(view.holdsFor({ ...d, level: 'parallel' }), false);
  assert.equal(view.holdsFor({ ...d, level: 'parallel', claimed: true }), true);
  assert.equal(view.holdsFor({ ...d, level: 'recent', claimed: true }), false);
  assert.equal(view.holdsFor({ ...d, login: null }), false);
  assert.equal(view.holdsFor(null), false);
  assert.equal(view.holdSentence(d), "alim's Codex is editing src/a.ts right now.");
  assert.match(view.pickAnotherReason(d), /Pick another file/);
  assert.doesNotMatch(view.askBody(d), /prompt|task/i, 'the ask says only what the room already knows');
});

/** Element constructors that record what they were given, as a surface's table would be called. */
const E = Object.fromEntries(['Box', 'Text', 'Button', 'Link'].map((type) => [type, (props) => ({ type, props })]));
const walk = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  for (const child of node.props?.children ?? []) walk(child, out);
  return out;
};

test('the trees use only what every surface draws, frame nothing, and give the hold three keyed buttons on 1, 2 and 3', () => {
  const hold = drawBand(E, { kind: 'hold', text: 'x', login: 'alim', left: 6, onPick() {}, onAsk() {}, onAnyway() {} });
  const buttons = walk(hold).filter((n) => n.type === 'Button');
  assert.deepEqual(buttons.map((b) => [b.props.key, b.props.hotkey, b.props.label]), [
    ['pick-another', '1', 'Pick another file'],
    ['ask-agent', '2', "Ask alim's agent"],
    ['edit-anyway', '3', 'Edit anyway'],
  ]);
  assert.ok(walk(hold).some((n) => n.type === 'Text' && n.props.children[0] === 'Goes ahead in 6 s.'));
  const pane = drawPane(E, view.paneLines({ lobby: { kind: 'ok', data: snapshot() }, cabinet: 'https://agentmash.dev/app' }));
  for (const tree of [hold, pane]) {
    for (const node of walk(tree)) {
      assert.ok(['Box', 'Text', 'Button', 'Link'].includes(node.type), node.type);
      assert.equal(node.props.borderStyle, undefined, 'no frame around text');
      assert.ok(!Object.values(node.props).includes(undefined), `no prop handed as undefined on ${node.type}`);
    }
  }
  const words = walk(pane).filter((n) => n.type === 'Text').map((n) => n.props.children.join(''));
  assert.ok(words.some((w) => w === '●'), 'a status dot beside a live name');
  assert.ok(!words.some((w) => /^0\d\b/.test(w)), 'no 01 02 numbering');
  assert.ok(!words.some((w) => /\p{Extended_Pictographic}/u.test(w)), 'no emoji');
});

test('the mod passes Claude Code\'s own tests (claude plugin test), when AGENTMASH_CLAUDE_BIN names a Claude Code to run them', { skip: !process.env.AGENTMASH_CLAUDE_BIN }, () => {
  const home = tempDir('agentmash-claude-test-');
  const out = execFileSync(process.env.AGENTMASH_CLAUDE_BIN, ['plugin', 'test', MOD], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') },
    timeout: 240_000,
  });
  assert.match(out, / 0 fail/);
});
