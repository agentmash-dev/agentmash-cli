// `agentmash room`: what the window says about a room, that every moment it
// calls agentmash's doing really happened, and that a frame always fits.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { demoReader } from '../room/demo.mjs';
import { frame } from '../room/draw.mjs';
import { TOAST_MS, fold, initial } from '../room/model.mjs';
import { run } from '../room/run.mjs';

const START = Date.parse('2026-12-11T10:02:00Z');

/** The demo played step by step on a clock we hold, with the state after each step. */
async function played(steps = 9) {
  let now = START;
  const demo = demoReader({ now: () => now });
  let state = initial(now);
  const after = [];
  for (let i = 0; i < steps; i++) {
    state = fold(state, await demo.read(), now);
    after.push({ now, state, events: state.events.length });
    now += demo.hold();
  }
  return { state, after, now, demo };
}

const plain = (state, size, now) => frame(state, { columns: size[0], rows: size[1], depth: 0, now }).map((l) => l.plain);

/** A reading of one person and their agent, for the small cases. */
function reading({ sessions = [], events = [], claims = [], collisions = [], local = [], impact } = {}) {
  return {
    members: {
      label: 'repo',
      members: [
        { login: 'me', display_name: 'Me', is_you: true, status: 'working', sessions },
        { login: 'alim', display_name: 'Alim', status: 'working', sessions: [{ id: 'a1', agent: 'codex', files: ['src/api/auth.ts'] }] },
      ],
    },
    activity: { you: ['me'], events, claims },
    collisions: { collisions },
    local,
    ...(impact === undefined ? {} : { impact }),
  };
}

test('the first reading is history: it fills the feed quietly and raises no notification', async () => {
  const { after } = await played(1);
  const { state } = after[0];
  assert.deepEqual(
    state.events.map((e) => e.text),
    ['Alim’s Codex started on src/api/auth.ts.', 'Aru’s Cursor started on web/billing/invoice.tsx.', 'Aru’s Cursor started on web/billing/plans.ts.']
  );
  assert.ok(state.events.every((e) => !e.help));
  assert.equal(state.toasts.length, 0);
});

test('each of agentmash’s moments is written once, in the order they happened, and counted', async () => {
  const { state } = await played();
  const help = state.events.filter((e) => e.help).map((e) => [e.kind, e.text]);
  assert.deepEqual(help, [
    ['split', 'Your task is split across 3 agents.'],
    ['caught', 'Your Claude Code was about to edit auth.ts. Alim’s Codex is in it.'],
    ['steered', 'Your Claude Code went to session.ts instead.'],
    ['collision', 'Your Claude Code and Aru’s Cursor are both in settings.tsx.'],
    ['settled', 'settings.tsx is clear. Aru’s Cursor moved to plans.ts.'],
  ]);
  assert.deepEqual(state.counts, { caught: 1, steered: 1, split: 1, settled: 1 });
});

test('reading the same room again writes nothing new', async () => {
  const { state, now, demo } = await played();
  const before = state.events.length;
  const again = fold(state, await demo.read(), now);
  assert.equal(again.events.length, before);
});

test('after a warning, an edit of the same file is "went ahead", and only an edit elsewhere is "steered"', () => {
  const warned = [{ id: 'w', at: START, session: 's1', tool: 'claude', level: 'active', file: 'src/api/auth.ts', other: { login: 'alim', tool: 'codex' } }];
  const s1 = [{ id: 's1', agent: 'claude', files: ['src/api/auth.ts'] }];
  let state = fold(null, reading(), START);
  state = fold(state, reading({ sessions: s1, local: warned }), START + 1000);
  state = fold(state, reading({ sessions: s1, local: warned, events: [{ id: 1, developer: 'me', session_id: 's1', event_type: 'edit', file_path: 'src/api/auth.ts', ts: START + 2000 }] }), START + 3000);
  const kinds = state.events.map((e) => e.kind);
  assert.ok(kinds.includes('caught'));
  assert.ok(kinds.includes('went-ahead'));
  assert.ok(!kinds.includes('steered'));
  assert.equal(state.counts.steered, 0);
});

test('an edit long after the warning settles nothing: the window is the server’s ten minutes', () => {
  const warned = [{ id: 'w', at: START, session: 's1', tool: 'claude', level: 'active', file: 'src/api/auth.ts', other: { login: 'alim', tool: 'codex' } }];
  let state = fold(null, reading(), START);
  state = fold(state, reading({ local: warned }), START + 1000);
  state = fold(state, reading({ local: warned, events: [{ id: 1, developer: 'me', session_id: 's1', event_type: 'edit', file_path: 'src/other.ts', ts: START + 11 * 60_000 }] }), START + 11 * 60_000);
  assert.ok(!state.events.some((e) => e.kind === 'steered' || e.kind === 'went-ahead'));
});

test('a quiet heads-up is a line, never a notification, and a nearby edit is not shown at all', () => {
  const local = [
    { id: 'r', at: START, session: 's1', tool: 'claude', level: 'recent', file: 'src/a.ts', other: { login: 'alim', tool: 'codex' } },
    { id: 'n', at: START, session: 's1', tool: 'claude', level: 'nearby', file: 'src/b.ts', other: { login: 'alim', tool: 'codex' } },
  ];
  let state = fold(null, reading(), START);
  state = fold(state, reading({ local }), START + 1000);
  assert.deepEqual(state.events.filter((e) => e.at >= START).map((e) => e.kind), ['heads-up']);
  assert.equal(state.toasts.length, 0);
});

test('nothing a person typed reaches the screen, even if a server still sent it', () => {
  const events = [{ id: 9, developer: 'alim', session_id: 'a1', event_type: 'prompt', task_hint: 'the words Alim typed to his agent', ts: START }];
  let state = fold(null, reading({ events }), START);
  state = fold(state, reading({ events }), START + 1000);
  const screen = plain(state, [110, 32], START + 1000).join('\n');
  assert.ok(!screen.includes('the words Alim typed'));
});

test('a frame is exactly the window, line for line, at every step and every size', async () => {
  let now = START;
  const demo = demoReader({ now: () => now });
  let state = initial(now);
  for (let i = 0; i < 9; i++) {
    state = fold(state, await demo.read(), now);
    for (const [w, h] of [[64, 18], [80, 24], [110, 32], [160, 48]]) {
      for (const at of [now, now + 1000, now + TOAST_MS + 1]) {
        const lines = plain(state, [w, h], at);
        assert.equal(lines.length, h, `${w}x${h} step ${i}`);
        for (const line of lines) assert.ok([...line].length <= w, `${w}x${h} step ${i}: ${line}`);
      }
    }
    now += demo.hold();
  }
});

test('a collision stays in the room in the smallest window: the quiet corners give way first', async () => {
  const { after } = await played(6);
  const { state, now } = after[5];
  const screen = plain(state, [64, 18], now + 1000).join('\n');
  assert.match(screen, /▲ settings\.tsx/);
  assert.match(screen, /\+ 3 more: src\/api, web\/billing, test/);
  // at 80 by 24, the size a new terminal window opens at, every corner fits
  const usual = plain(state, [80, 24], now + 1000).join('\n');
  for (const corner of ['src/api', 'web/billing', 'src/pages', 'test']) assert.ok(usual.includes(`╭─ ${corner} `), corner);
});

test('the room is one room: its walls carry the space’s name, and its bottom wall has a door', async () => {
  const { state, now } = await played(3);
  const screen = plain(state, [110, 32], now);
  const top = screen.find((l) => l.includes('╔'));
  assert.match(top, /╔═+ acme-web ═+╗/);
  assert.match(screen.find((l) => l.includes('╚')), /╚═+╛ {6}╘═+╝/);
  // and the column is centred: as much space left of the walls as right of them
  const right = 110 - top.length;
  const left = top.length - top.trimStart().length;
  assert.ok(Math.abs(left - right) <= 1, `${left} left, ${right} right`);
});

test('rooms keep their places when a collision appears in one of them', async () => {
  const zones = async (steps) => {
    const { state, now } = await played(steps);
    return plain(state, [110, 32], now + TOAST_MS).join('\n').match(/╭─ [\w./-]+/g).map((t) => t.slice(3));
  };
  assert.deepEqual(await zones(6), await zones(5));
});

test('the last moment stands as a card, lit while it is new, and the ones before it are a line each', async () => {
  const { after } = await played(5);
  const { state, now } = after[4];
  const at = (t) => frame(state, { columns: 110, rows: 32, depth: 16777216, now: t });
  const top = (lines) => lines.find((l) => l.plain.includes('╭─ ↪ steered away'));
  // new: its edge is in its colour (agentmash's green for steered away); later: the quiet edge of the room's corners
  assert.match(top(at(now + 1000)).painted, /\x1b\[38;2;63;185;80m╭─/);
  assert.match(top(at(now + TOAST_MS + 1)).painted, /\x1b\[38;2;52;59;69m╭─/);
  const screen = at(now + 1000).map((l) => l.plain).join('\n');
  assert.match(screen, /│ Your Claude Code went to session\.ts instead\./);
  assert.ok(!/\d\d:\d\d {2}↪ steered/.test(screen), 'the card is not repeated as a line');
  assert.match(screen, /\d\d:\d\d {2}▲ caught {4}Your Claude Code was about to edit auth\.ts\./);
  // the room's own news (started, claimed, finished) is the room's to show, not the feed's
  assert.ok(!/started on|claimed|finished/.test(screen));
});

test('before agentmash has done anything, the card says so instead of staying empty', () => {
  const state = fold(null, reading(), START);
  assert.match(plain(state, [110, 32], START).join('\n'), /Nothing to step in on yet\./);
});

test('an agent keeps its number when another of the same person leaves', () => {
  const two = [
    { id: 's1', agent: 'claude', files: ['src/a.ts'] },
    { id: 's2', agent: 'claude', files: ['src/b.ts'] },
    { id: 's3', agent: 'claude', files: ['src/c.ts'] },
  ];
  let state = fold(null, reading({ sessions: two }), START);
  assert.match(plain(state, [110, 32], START).join('\n'), /c\.ts.*Claude 3/);
  state = fold(state, reading({ sessions: [two[0], two[2]] }), START + 1000);
  assert.match(plain(state, [110, 32], START + 1000).join('\n'), /c\.ts.*Claude 3/);
});

test('the week’s numbers use the contract’s words, and with no impact from the server there is no line at all', () => {
  const impact = { form: 'space', totals: { warnings: { active: 1, stale: 0, parallel: 2, recent: 1, nearby: 0 }, steered: 2, proceeded: 1, pending: 1 } };
  const counted = fold(null, reading({ impact }), START);
  assert.match(plain(counted, [110, 32], START).join('\n'), /this week {3}4 warnings before edits {2}· {2}2 steered away {2}· {2}1 went ahead {2}· {2}1 still open/);
  const none = fold(null, reading({ impact: null }), START);
  const screen = plain(none, [110, 32], START).join('\n');
  assert.ok(!/warnings before edits|steered away/.test(screen));
});

test('the demo says it is a recording on every frame', async () => {
  const { state, now } = await played(3);
  for (const size of [[64, 18], [80, 24], [160, 48]]) assert.match(plain(state, size, now).join('\n'), /agentmash {3}recorded demo/);
});

/** A stream that keeps what is written, as a pipe or a log file would get it. */
function sink() {
  const chunks = [];
  const stream = new Writable({
    write(chunk, _enc, done) {
      chunks.push(String(chunk));
      done();
    },
  });
  stream.isTTY = false;
  return { stream, text: () => chunks.join('') };
}

test('piped, the window writes one plain frame and no escape codes', async () => {
  const out = sink();
  const demo = demoReader();
  await run({ read: demo.read, stream: out.stream, env: {}, once: true });
  assert.match(out.text(), /╔═+ acme-web ═+╗/);
  assert.ok(!out.text().includes('\x1b'));
});

test('a server that does not answer is said plainly, never drawn as an empty room', async () => {
  const out = sink();
  await run({
    read: async () => {
      throw new Error('down');
    },
    stream: out.stream,
    env: {},
    once: true,
  });
  assert.match(out.text(), /could not reach the agentmash server/);
  assert.ok(!out.text().includes('Nobody is in a file'));
});

test('the room holds its place on the screen while a desk sits down in it', async () => {
  let now = START;
  const demo = demoReader({ now: () => now });
  let state = initial(now);
  const wallRow = () => plain(state, [110, 40], now).findIndex((l) => l.includes('╔'));
  const rows = [];
  for (let i = 0; i < 6; i++) {
    state = fold(state, await demo.read(), now);
    rows.push(wallRow());
    now += demo.hold();
  }
  assert.equal(new Set(rows).size, 1, `the walls moved: ${rows.join(', ')}`);
});

test('a moment this machine’s hooks noted reads as the warning it was, a claim alone included', async () => {
  const { asWarning } = await import('../room/live.mjs');
  const noted = [
    { v: 1, at: START + 1000, session: 's1', tool: 'claude', level: 'active', file: 'src/api/auth.ts', login: 'alim', other_tool: 'codex' },
    { v: 1, at: START + 2000, session: 's1', tool: 'claude', level: 'claimed', file: 'src/pages/settings.tsx', login: 'alim', other_tool: null },
    { v: 1, at: START + 2500, session: 's1', tool: 'claude', level: 'claimed', file: 'src/lib.ts', login: 'me', other_tool: null, mine: true },
  ];
  let state = fold(null, reading(), START);
  state = fold(state, reading({ local: noted.map(asWarning) }), START + 3000);
  assert.deepEqual(
    state.events.filter((e) => e.kind === 'caught').map((e) => e.text),
    ['Your Claude Code was about to edit auth.ts. Alim’s Codex is in it.', 'Your Claude Code was about to edit settings.tsx. Alim claimed it.', 'Your Claude Code was about to edit lib.ts. Your other agent claimed it.']
  );
});

test('room on and room off say whether the window opens by itself, and the setting stays on this machine', async () => {
  const { spawnSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'room-cli-'));
  try {
    const cli = (action) => spawnSync(process.execPath, [new URL('../agentmash.mjs', import.meta.url).pathname, 'room', action], { env: { ...process.env, AGENTMASH_HOME: home, NO_COLOR: '1' }, encoding: 'utf8' });
    const settings = () => JSON.parse(fs.readFileSync(path.join(home, '.agentmash', 'room', 'settings.json'), 'utf8'));
    assert.match(cli('on').stdout, /opens by itself as a session starts/);
    assert.deepEqual(settings(), { auto: true });
    assert.match(cli('off').stdout, /no longer opens by itself/);
    assert.deepEqual(settings(), { auto: false });
    assert.match(cli('sideways').stderr, /unknown: agentmash room sideways/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('an old claim with nobody in its file is counted under the room, not drawn in it; a fresh one is a desk', () => {
  const old = { id: 'c-old', developer: 'me', session_id: 'x', task: 'from last week', paths: ['server/src/db.ts', 'server/src/app.ts'], created_ts: START - 6 * 86_400_000, expires_ts: START + 86_400_000, until: 'merged' };
  const fresh = { id: 'c-new', developer: 'me', session_id: 'y', task: 'now', paths: ['cli/room/draw.mjs'], created_ts: START - 60_000, expires_ts: START + 3_600_000 };
  const state = fold(null, reading({ claims: [old, fresh] }), START);
  const screen = plain(state, [110, 32], START).join('\n');
  assert.ok(!screen.includes('db.ts'));
  assert.match(screen, /draw\.mjs/);
  assert.match(screen, /2 more files claimed, nobody in them now/);
});
