// mash_overview and list_teammates as the renderers draw them, from fixtures:
// people by name and never by activity, which space an answer covers and its
// cabinet link, a person working alone (never worded as something broken, and
// never like a server that did not answer), the one suggestion a solo person
// hears and how often, and the viewer's own free agent-hours at 80%, at the limit
// and at the ceiling.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tempDir } from './tmp.mjs';

const HOOKS = path.join(path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url)))), 'hooks');
const { cabinetUrl, renderMashOverview, renderTeammates, soloHint } = await import(pathToFileURL(path.join(HOOKS, 'mcp_render.mjs')).href);

const SERVER = 'https://agentmash.dev';
const SPACE = { id: 'sp_AAAAAAAAAAAAAAAAAAAAAA', name: 'Acme' };
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString();
const ok = (data) => ({ ok: true, data });
const coordination = (extra = {}) => ({ url: SERVER, developer: 'carol', room: 'mash_x', roomRef: 'rm_0123456789', ...extra });
const noHint = () => null;

function member(login, overrides = {}) {
  return { login, display_name: login, is_you: false, status: 'offline', last_online_at: null, sessions: [], ...overrides };
}
const session = (overrides = {}) => ({ agent: 'codex', intent: 'tidy the routes', branch: 'main', files: ['src/a.ts'], updated_at: minutes(-1), ...overrides });
const members = (list, extra = {}) => ok({ label: 'acme-web', repo: 'acme/acme-web', you: 'carol', members: list, invited: [], ...extra });
const activity = (extra = {}) => ok({ label: 'acme-web', you: ['carol'], sessions: [], hot_files: [], ...extra });
const noCollisions = ok({ collisions: [] });

const rowsOf = (text) => text.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| who') && !l.startsWith('| ---'));

test('two teammates with different last-activity times still come out by login, the viewer first', () => {
  const list = [
    member('zed', { status: 'working', last_online_at: minutes(0), sessions: [session({ updated_at: minutes(0) })] }),
    member('Amir', { status: 'offline', last_online_at: minutes(-600) }),
    member('carol', { is_you: true, status: 'online', last_online_at: minutes(-30) }),
  ];
  const overview = renderMashOverview({ members: members(list), activity: activity(), collided: noCollisions }, coordination(), { hint: noHint });
  assert.deepEqual(rowsOf(overview).map((r) => r.split(' | ')[0].replace(/^\| /, '')), ['carol (you)', 'Amir', 'zed']);
  const team = renderTeammates(members(list).data);
  assert.deepEqual(rowsOf(team).map((r) => r.split(' | ')[0].replace(/^\| /, '')), ['carol (you)', 'Amir', 'zed']);
});

test('the answer names the space it covers and ends with its cabinet link, or the cabinet itself when there is no space', () => {
  const list = [member('carol', { is_you: true, status: 'online' }), member('alim', { status: 'online' })];
  const named = renderMashOverview({ members: members(list), activity: activity(), collided: noCollisions }, coordination({ space: SPACE }), { hint: noHint });
  assert.match(named, /^Space Acme: alim is online, and there are no active collisions\.\n/);
  assert.match(named, /\nThe cabinet has more on this space: https:\/\/agentmash\.dev\/app\/s\/sp_AAAAAAAAAAAAAAAAAAAAAA\n/);

  // a server that does not name the space yet: the room's label, and the cabinet's start page
  const unnamed = renderMashOverview({ members: members(list), activity: activity(), collided: noCollisions }, coordination(), { hint: noHint });
  assert.match(unnamed, /^Space acme-web: /);
  assert.match(unnamed, /\nThe cabinet has more on your spaces: https:\/\/agentmash\.dev\/app\n/);

  const team = renderTeammates(members(list).data, coordination({ space: SPACE }));
  assert.match(team, /^Space Acme has 2 people/);
  assert.match(team, /\nThe cabinet has more on these people: https:\/\/agentmash\.dev\/app\/s\/sp_AAAAAAAAAAAAAAAAAAAAAA\/people\n/);
});

test('cabinetUrl is the one shape of a cabinet link: a space by its id, a page or a task, else the cabinet', () => {
  assert.equal(cabinetUrl('https://agentmash.dev/', SPACE), 'https://agentmash.dev/app/s/sp_AAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(cabinetUrl(SERVER, SPACE, 'chat'), 'https://agentmash.dev/app/s/sp_AAAAAAAAAAAAAAAAAAAAAA/chat');
  assert.equal(cabinetUrl(SERVER, SPACE, 'analytics'), 'https://agentmash.dev/app/s/sp_AAAAAAAAAAAAAAAAAAAAAA/analytics');
  assert.equal(cabinetUrl(SERVER, SPACE, 'tasks/T-12'), 'https://agentmash.dev/app/s/sp_AAAAAAAAAAAAAAAAAAAAAA/tasks/T-12');
  assert.equal(cabinetUrl(SERVER, SPACE, 'no-such-page'), 'https://agentmash.dev/app/s/sp_AAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(cabinetUrl(SERVER, null, 'tasks'), 'https://agentmash.dev/app');
  assert.equal(cabinetUrl(SERVER, { id: '../evil', name: 'x' }), 'https://agentmash.dev/app', 'only a space id is put in a link');
});

test('working alone reads as a fact with your own agents beside it, never as something broken or unreachable', () => {
  const list = [member('carol', { is_you: true, status: 'working', sessions: [session(), session({ agent: 'claude', intent: 'write the tests', files: ['test/a.test.ts'] }), session({ agent: 'codex', intent: 'a subagent on docs', files: ['README.md'] })] })];
  const text = renderMashOverview({ members: members(list), activity: activity(), collided: noCollisions }, coordination({ space: SPACE }), { hint: noHint });
  assert.match(text, /^Space Acme: you are the only one here so far, with 3 of your agents working at once, and there are no active collisions\.\n/);
  assert.equal(rowsOf(text).length, 3, 'each of your agents is its own row, so parallel work shows');
  assert.doesNotMatch(text, /nobody|no one|empty|unknown|unreachable|could not/i);

  const one = renderMashOverview({ members: members([member('carol', { is_you: true, status: 'working', sessions: [session()] })]), activity: activity(), collided: noCollisions }, coordination(), { hint: noHint });
  assert.match(one, /you are the only one here so far, with one agent of yours working, and/);
});

test('a solo person hears scan once per room, then orchestrate and add-teammate at most once a day, and nothing in between', () => {
  const home = tempDir('agentmash-hints-');
  const before = process.env.AGENTMASH_HOME;
  process.env.AGENTMASH_HOME = home;
  try {
    const at = Date.parse('2026-12-03T10:00:00Z');
    const c = coordination();
    assert.equal(soloHint(c, at), 'scan');
    assert.equal(soloHint(c, at + 60_000), 'solo');
    assert.equal(soloHint(c, at + 2 * 60_000), null, 'said today already');
    assert.equal(soloHint(c, at + 25 * 60 * 60_000), 'solo', 'a day later');
    assert.equal(soloHint(coordination({ roomRef: 'rm_other', room: 'mash_y' }), at), 'scan', 'another room is its own');
    const kept = fs.readFileSync(path.join(home, '.agentmash', 'mash-hints.json'), 'utf8');
    assert.ok(!kept.includes('mash_x') && !kept.includes('rm_0123456789'), 'the room is kept by a hash, never its key');

    const alone = { members: members([member('carol', { is_you: true, status: 'online' })]), activity: activity(), collided: noCollisions };
    const first = renderMashOverview(alone, coordination({ roomRef: 'rm_fresh', room: 'mash_z' }));
    assert.match(first, /\nIf you have not run it in this repository yet, `scan` counts how often agents changed the same files in its git history, and needs no account\.\n/);
    const second = renderMashOverview(alone, coordination({ roomRef: 'rm_fresh', room: 'mash_z' }));
    assert.match(second, /\nYou can run several of your own agents at once on one goal with `orchestrate`, and bring a person in with `add-teammate` whenever you want one\.\n/);
    const third = renderMashOverview(alone, coordination({ roomRef: 'rm_fresh', room: 'mash_z' }));
    assert.doesNotMatch(third, /`scan`|`orchestrate`/);

    // with a teammate there is no solo suggestion at all
    const team = { ...alone, members: members([member('carol', { is_you: true }), member('alim')]) };
    assert.doesNotMatch(renderMashOverview(team, coordination({ roomRef: 'rm_team', room: 'mash_t' })), /`scan`|`orchestrate`/);
  } finally {
    if (before === undefined) delete process.env.AGENTMASH_HOME;
    else process.env.AGENTMASH_HOME = before;
  }
});

test('the viewer’s own free month at 32 hours, at 40 and at the ceiling is one calm sentence with the cabinet settings link, and nothing under 32', () => {
  const list = [member('carol', { is_you: true, status: 'online' })];
  // the hours are each developer's own, so the sentence reads GET /api/v1/lobby/agent-hours, the viewer's month
  const meter = (state, extra = {}) =>
    ok({
      account: 'acme',
      agent_hours: { account: 'acme', month: '2026-12', state, limit_hours: 40, ceiling_hours: 50, used_hours: 32.4, percent: 81, resets_at: '2027-01-01T00:00:00.000Z', ...extra },
    });
  const at = (hours, extra = {}) =>
    renderMashOverview({ members: members(list), activity: activity(extra), collided: noCollisions, hours }, coordination({ space: SPACE }), { hint: () => 'scan' });
  const settings = 'https://agentmash\\.dev/app/s/sp_AAAAAAAAAAAAAAAAAAAAAA/settings';

  // the server's own words at a session's start and in its 402 (approved by Damir on 2026-12-04), the cabinet in
  // place of the pricing page
  const warning = at(meter('warning'));
  assert.match(
    warning,
    new RegExp(`\nYou have used 32\\.4 of your 40 free agent-hours this month, across every repository and team you work in\\. They reset on January 1 \\(UTC\\), and the team plan has no limit: ${settings}\n`)
  );
  assert.doesNotMatch(warning, /`scan`/, 'no suggestion beside a limit');

  const limit = at(meter('exhausted', { used_hours: 40, percent: 100 }));
  assert.match(
    limit,
    new RegExp(
      `\nYou have used all 40 of your free agent-hours this month, across every repository and team you work in, so your new agent sessions are not shared until they reset on January 1 \\(UTC\\) or a team you work in upgrades: ${settings}\\. Sessions already running carry on\\.\n`
    )
  );
  assert.doesNotMatch(limit, /Error|stack|at .*\.mjs/);

  const ceiling = at(meter('ceiling', { used_hours: 50, percent: 125 }));
  assert.match(
    ceiling,
    new RegExp(
      `\nYou have used your 40 free agent-hours for December and the 10 more that sessions already running may use, so nothing more of yours is shared until the hours reset on January 1 \\(UTC\\) or a team you work in upgrades: ${settings}\\. Your agent keeps working\\.\n`
    )
  );

  // under 32 hours, on a paid plan (no meter), or from a server that could not say: nothing about the hours
  assert.doesNotMatch(at(meter('ok', { used_hours: 31.9, percent: 79 })), /agent-hours/);
  assert.doesNotMatch(at(ok({ account: 'acme', agent_hours: null })), /agent-hours/);
  assert.doesNotMatch(at({ ok: false, reason: 'unreachable', detail: 'connect ECONNREFUSED' }), /agent-hours/);
  // /activity's agent_hours is the room's minutes, held to no limit: it never speaks for the viewer, whatever it says
  assert.doesNotMatch(at(null, { agent_hours: { account: 'acme', state: 'warning', limit_hours: 40, used_hours: 32.4, per: 'room' } }), /agent-hours/);
});
