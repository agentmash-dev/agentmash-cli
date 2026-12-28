// The room window's two feeds from the hooks (lib.mjs): the moments the
// pre-edit hook notes for `npx agentmash room` on this machine, with no words
// of anyone's request, and the window opened beside a session as it starts,
// at most once a day a room, never where nobody sees it, and only once setup
// turned it on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MOMENTS_MAX_BYTES, momentsFile, noteMoment, openRoomWindow, readMoments, readRoomWindow, roomTerminal, roomWindowAuto, setRoomWindowAuto, writeRoomWindow } from '../lib.mjs';
import { HOLDER, machine, runHook, session, startServer } from './fixtures.mjs';
import { tempDir } from './tmp.mjs';

/** Each test its own ~/.agentmash: the helpers read AGENTMASH_HOME when they are called. */
function home(t) {
  const dir = tempDir('room-window-');
  const before = process.env.AGENTMASH_HOME;
  process.env.AGENTMASH_HOME = dir;
  t.after(() => {
    if (before === undefined) delete process.env.AGENTMASH_HOME;
    else process.env.AGENTMASH_HOME = before;
  });
  return dir;
}

const ROOM = 'rm_0123456789abcdefghijkl';
const SEEN = { PATH: '/usr/bin:/bin' };
// a desktop to open on, whatever machine runs the test: a Linux runner has no display and sees nothing
const MAC = 'darwin';
const NOON = Date.parse('2026-12-11T12:00:00');
const advisedOn = (file, level, developer = 'alim') => ({ file, advice: { level, developer } });

test('a warned call is noted for the room window: the loudest file, its level and whose agent, and nothing anyone wrote', (t) => {
  home(t);
  const answers = [['src/api/auth.ts', { holders: [{ developer: 'alim', tool: 'codex', task_hint: 'the words alim typed' }], claims: [] }]];
  const noted = noteMoment({ room: ROOM, sessionId: 's1', client: null, advised: [advisedOn('src/a.ts', 'nearby'), advisedOn('src/api/auth.ts', 'active')], answers, now: NOON });
  assert.deepEqual(noted, { v: 1, at: NOON, session: 's1', tool: 'claude', level: 'active', file: 'src/api/auth.ts', login: 'alim', other_tool: 'codex', mine: false });
  const line = fs.readFileSync(momentsFile(ROOM), 'utf8');
  assert.doesNotMatch(line, /typed/);
  assert.deepEqual(readMoments(ROOM), [noted]);
});

test('a teammate’s claim alone is noted as claimed, another agent names itself, and nothing advised notes nothing', (t) => {
  home(t);
  const answers = [['src/pages/settings.tsx', { holders: [], claims: [{ developer: 'aru', task: 'settings copy' }] }]];
  const noted = noteMoment({ room: ROOM, sessionId: 's2', client: 'codex', advised: [{ file: 'src/pages/settings.tsx', claimAdvice: {} }], answers, now: NOON });
  assert.equal(noted.level, 'claimed');
  assert.equal(noted.login, 'aru');
  assert.equal(noted.tool, 'codex');
  assert.doesNotMatch(fs.readFileSync(momentsFile(ROOM), 'utf8'), /settings copy/);
  assert.equal(noteMoment({ room: ROOM, sessionId: 's2', advised: [], answers: [], now: NOON }), null);
  assert.equal(noteMoment({ room: '', sessionId: 's2', advised: [advisedOn('a.ts', 'active')], answers: [] }), null);
});

test('another agent of the person’s own is noted too, as theirs: the catch a person working alone sees', (t) => {
  home(t);
  const answers = [['hooks/session_end.mjs', { holders: [], claims: [{ developer: 'me', yours: true, task: 'my other task' }] }]];
  const noted = noteMoment({ room: ROOM, sessionId: 's3', advised: [{ file: 'hooks/session_end.mjs', claimAdvice: {} }], answers, now: NOON });
  assert.equal(noted.level, 'claimed');
  assert.equal(noted.mine, true);
  assert.doesNotMatch(fs.readFileSync(momentsFile(ROOM), 'utf8'), /my other task/);
});

test('reading moments keeps the ones since a time and skips a line a crash cut short', (t) => {
  home(t);
  noteMoment({ room: ROOM, sessionId: 's', advised: [advisedOn('old.ts', 'active')], answers: [], now: NOON - 60 * 60_000 });
  fs.appendFileSync(momentsFile(ROOM), '{"v":1,"at":');
  fs.appendFileSync(momentsFile(ROOM), '\n');
  noteMoment({ room: ROOM, sessionId: 's', advised: [advisedOn('new.ts', 'stale')], answers: [], now: NOON });
  assert.deepEqual(readMoments(ROOM, { since: NOON - 60_000 }).map((m) => m.file), ['new.ts']);
  assert.deepEqual(readMoments('rm_nobody'), []);
});

test('the file is cut to its last day once it grows past its size', (t) => {
  home(t);
  const old = JSON.stringify({ v: 1, at: NOON - 2 * 86_400_000, session: 's', tool: 'claude', level: 'active', file: 'x'.repeat(300), login: null, other_tool: null });
  fs.mkdirSync(path.dirname(momentsFile(ROOM)), { recursive: true });
  fs.writeFileSync(momentsFile(ROOM), `${old}\n`.repeat(Math.ceil(MOMENTS_MAX_BYTES / old.length) + 5));
  noteMoment({ room: ROOM, sessionId: 's', advised: [advisedOn('today.ts', 'active')], answers: [], now: NOON });
  assert.ok(fs.statSync(momentsFile(ROOM)).size < 10_000);
  assert.deepEqual(readMoments(ROOM).map((m) => m.file), ['today.ts']);
});

test('the pre-edit hook notes the moment for the room window as it warns its agent', async () => {
  const claim = { developer: 'alice', file_path: 'src/models/user.ts', paths: ['src/models'], task: 'soft deletes', created_ts: Date.now() - 60_000, expires_ts: Date.now() + 3_600_000 };
  const server = await startServer({ claims: [claim] });
  const m = machine(server.port);
  try {
    const edit = { session_id: session(), cwd: m.project, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(m.project, 'src/models/user.ts'), old_string: 'id: string', new_string: 'id: string; name: string' }, tool_use_id: 'toolu_room1' };
    const out = await runHook('pre_tool_use.mjs', edit, m.env, ['--global']);
    assert.equal(out.code, 0);
    const dir = path.join(m.home, '.agentmash', 'room');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
    assert.equal(files.length, 1, 'one room, one file');
    const [moment] = fs.readFileSync(path.join(dir, files[0]), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(moment.file, 'src/models/user.ts');
    assert.equal(moment.login, 'alice');
    assert.equal(moment.session, edit.session_id);
    assert.doesNotMatch(JSON.stringify(moment), new RegExp(`soft deletes|${HOLDER.task_hint}`));
  } finally {
    await server.close();
  }
});

/** A terminal that records what it was asked to open, instead of opening anything. */
function recorder() {
  const opened = [];
  return { opened, terminal: { name: 'test', run: (cmd, dir) => ['term', [cmd, dir]] }, launch: (bin, args, cwd) => opened.push({ bin, args, cwd }) };
}

test('the window does not open by itself until setup turns it on, and stops when turned off', (t) => {
  home(t);
  const r = recorder();
  assert.equal(roomWindowAuto(SEEN), false);
  assert.deepEqual(openRoomWindow({ room: ROOM, projectDir: '/repo', env: SEEN, platform: MAC, now: NOON, ...r }), { opened: false, why: 'off' });
  setRoomWindowAuto(true);
  assert.equal(openRoomWindow({ room: ROOM, projectDir: '/repo', env: SEEN, platform: MAC, now: NOON, ...r }).opened, true);
  setRoomWindowAuto(false);
  writeRoomWindow(ROOM, { opened_at: 0 });
  assert.equal(openRoomWindow({ room: ROOM, projectDir: '/repo', env: SEEN, platform: MAC, now: NOON + 86_400_000, ...r }).why, 'off');
  // and a shell can say it either way
  assert.equal(roomWindowAuto({ AGENTMASH_ROOM_WINDOW: 'on' }), true);
  setRoomWindowAuto(true);
  assert.equal(roomWindowAuto({ AGENTMASH_ROOM_WINDOW: 'off' }), false);
  assert.equal(r.opened.length, 1);
});

test('one window a room: not while one is open, not twice for two sessions at once, not again the day it was closed', (t) => {
  home(t);
  setRoomWindowAuto(true);
  const r = recorder();
  const open = (now) => openRoomWindow({ room: ROOM, projectDir: '/repo', env: SEEN, platform: MAC, now, ...r });
  assert.equal(open(NOON).opened, true);
  assert.equal(open(NOON + 1000).why, 'opening', 'a second session starting with the first');
  writeRoomWindow(ROOM, { pid: process.pid, opened_at: NOON });
  assert.equal(open(NOON + 5 * 60_000).why, 'open');
  writeRoomWindow(ROOM, { pid: null, closed_at: NOON + 10 * 60_000 });
  assert.equal(open(NOON + 60 * 60_000).why, 'closed today');
  assert.equal(open(NOON + 86_400_000).opened, true, 'the next day it opens again');
  assert.equal(r.opened.length, 2);
  assert.ok(readRoomWindow(ROOM).opened_at >= NOON + 86_400_000);
});

test('never where nobody would see it: CI, SSH, a test run, a Linux session with no display', (t) => {
  home(t);
  setRoomWindowAuto(true);
  const r = recorder();
  for (const env of [{ CI: 'true' }, { SSH_CONNECTION: '1.2.3.4 5 6.7.8.9 22' }, { SSH_TTY: '/dev/ttys001' }, { NODE_TEST_CONTEXT: 'child-v8' }]) {
    assert.equal(openRoomWindow({ room: ROOM, projectDir: '/repo', env: { ...SEEN, ...env }, now: NOON, ...r }).why, 'unseen', JSON.stringify(env));
  }
  assert.equal(openRoomWindow({ room: ROOM, projectDir: '/repo', env: SEEN, platform: 'linux', now: NOON, ...r }).why, 'unseen');
  assert.equal(r.opened.length, 0);
});

test('on macOS, Terminal runs a script that goes to the repository and starts this version’s room', (t) => {
  const dir = home(t);
  setRoomWindowAuto(true);
  const opened = [];
  const done = openRoomWindow({ room: ROOM, projectDir: "/Users/me/it's a repo", env: SEEN, platform: 'darwin', now: NOON, version: '1.2.3', launch: (bin, args) => opened.push([bin, args]) });
  assert.deepEqual(done, { opened: true, how: 'Terminal' });
  const script = path.join(dir, '.agentmash', 'room', `${ROOM}.command`);
  assert.deepEqual(opened, [['open', ['-a', 'Terminal', script]]]);
  const body = fs.readFileSync(script, 'utf8');
  assert.match(body, /^#!\/bin\/sh\ncd '\/Users\/me\/it'\\''s a repo' \|\| exit 1\n/);
  assert.match(body, /exec '[^']*npx' -y agentmash@1\.2\.3 room --opened\n$/);
  assert.ok(fs.statSync(script).mode & 0o100, 'it can run');
});

test('the terminal beside the session: a tmux split, else the system’s own', () => {
  const has = (list) => (c) => list.includes(c);
  assert.deepEqual(roomTerminal({ env: { TMUX: '/tmp/tmux-501/default,1,0' }, platform: 'darwin', has: has(['tmux']) }).run('room', '/repo'), ['tmux', ['split-window', '-h', '-d', '-c', '/repo', 'room']]);
  assert.equal(roomTerminal({ env: {}, platform: 'darwin', has: has([]) }).name, 'Terminal');
  assert.deepEqual(roomTerminal({ env: {}, platform: 'linux', has: has(['konsole', 'xterm']) }).run('room', '/r'), ['konsole', ['-e', 'sh', '-c', "cd '/r' && room"]]);
  assert.equal(roomTerminal({ env: {}, platform: 'linux', has: has([]) }), null);
  assert.deepEqual(roomTerminal({ env: {}, platform: 'win32', has: has(['wt.exe']) }).run('room', 'C:\\r'), ['cmd.exe', ['/c', 'start', '""', 'wt.exe', '-w', 'new', '-d', 'C:\\r', 'cmd', '/k', 'room']]);
});
