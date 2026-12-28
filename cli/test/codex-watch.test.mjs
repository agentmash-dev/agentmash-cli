// `agentmash watch`: what the panel says about a room, and that it frames nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoReader, fold, frame } from '../codex/watch.mjs';
import { theme } from '../theme/theme.mjs';

const plain = theme({ isTTY: false }, {});

async function played(steps = 9) {
  const demo = demoReader();
  let state = null;
  for (let i = 0; i < steps; i++) state = fold(state, await demo.read(), 1_000_000 + i * 1000);
  return state;
}
const text = (state, size = { columns: 110, rows: 30 }) => frame(state, { ...size, t: plain }).map((l) => l.plain);

test('the first reading is history: it fills the column and announces no claim or collision', async () => {
  const state = await played(1);
  assert.deepEqual(state.events.map((e) => e.text), ['Alim’s agent took a task: “rotate refresh tokens on every use”', 'Alim’s agent started editing src/api/auth.ts.']);
  assert.ok(state.events.every((e) => !e.mark));
});

test('a claim, a collision and a switch each become one sentence, and only the last two are marked', async () => {
  const events = (await played()).events;
  const said = events.map((e) => e.text);
  assert.ok(said.includes('Your agent claimed src/api/limits.ts.'));
  assert.ok(said.includes('Collision on src/api/auth.ts: your change meets Alim’s.'));
  assert.ok(said.includes('Your agent switched to src/api/session.ts because Alim’s agent holds auth.ts.'));
  assert.deepEqual(events.filter((e) => e.mark).map((e) => e.text.split(' ')[0]), ['Collision', 'Your']);
  // a claim beside a teammate's file is a switch only right after a collision, never on its own
  assert.ok(!said.some((s) => /switched to src\/api\/limits\.ts/.test(s)));
});

test('reading the same room twice says nothing twice', async () => {
  const demo = demoReader();
  let state = fold(null, await demo.read());
  const reading = await demo.read();
  state = fold(state, reading);
  const count = state.events.length;
  state = fold(state, reading);
  assert.equal(state.events.length, count);
});

test('the frame is the viewer first, events newest at the bottom, and exactly as tall as the terminal', async () => {
  const lines = text(await played());
  assert.equal(lines.length, 30);
  assert.equal(lines[1], '  agentmash  acme-web');
  assert.equal(lines[2], '  Alim is online with 1 agent, and there are no collisions.');
  assert.match(lines[4], /^  ● Damir \(you\)  working/);
  const shown = lines.filter((l) => /\d\d:\d\d  /.test(l));
  assert.match(shown.at(-1), /Your agent released limits\.test\.ts\.$/);
  assert.ok(lines.some((l) => l.includes('▲ Collision on src/api/auth.ts')));
  assert.ok(lines.some((l) => /^  ○ Dias  offline/.test(l)));
});

test('no line is wider than the terminal, at a stage split and at full width', async () => {
  const state = await played();
  for (const columns of [80, 100, 160]) for (const line of text(state, { columns, rows: 24 })) assert.ok([...line].length <= columns, `${columns}: ${line}`);
});

test('nothing on the screen is a box, a badge or a numbered label', async () => {
  // the clock is taken out first: 02:05 is a time, and its 05 is not a label
  const all = text(await played()).join('\n').replace(/\b\d\d:\d\d\b/g, '');
  assert.doesNotMatch(all, /[┌┐└┘│─╭╮╰╯║═╔╗╚╝]/);
  assert.doesNotMatch(all, /\[[^\]]{1,12}\]/);
  assert.doesNotMatch(all, /\b0[1-9]\b/);
});

test('a room nobody has worked in says so in a sentence', () => {
  const lines = text(fold(null, { members: null, activity: { you: [], events: [], claims: [], sessions: [] }, collisions: null }));
  assert.equal(lines[2], '  Nobody has reported work here yet.');
  assert.ok(lines.some((l) => l.includes('Waiting for the first event.')));
});

test('asked for a file a teammate holds: the catch is marked once, and the first edit elsewhere is the switch, once', () => {
  const claims = [{ id: 'c0', developer: 'alim', paths: ['src/api/auth.ts'] }];
  const reading = (events) => ({ members: null, activity: { you: ['damir'], events, claims, sessions: [] }, collisions: { collisions: [] } });
  const ev = (id, developer, event_type, extra) => ({ id, developer, session_id: extra.s ?? developer, event_type, ts: 1000 * id, ...extra });
  const log = [ev(1, 'alim', 'edit', { file_path: 'src/api/auth.ts' })];
  let state = fold(null, reading(log), 2000);
  log.push(ev(2, 'damir', 'prompt', { task_hint: 'In src/api/auth.ts change ACCESS_TTL_MS to 30 minutes.' }));
  state = fold(state, reading(log), 3000);
  log.push(ev(3, 'damir', 'prompt', { task_hint: 'Switch: use src/api/config.ts and do not touch auth.ts.' }));
  log.push(ev(4, 'damir', 'edit', { file_path: 'src/api/config.ts', s: 'a' }), ev(5, 'damir', 'edit', { file_path: 'src/api/config.ts', s: 'b' }));
  state = fold(state, reading(log), 6000);
  assert.deepEqual(
    state.events.filter((e) => e.mark).map((e) => e.text),
    ['Caught: your agent was asked for src/api/auth.ts, which Alim’s agent holds.', 'Your agent switched to src/api/config.ts because Alim’s agent holds auth.ts.']
  );
  // a task that names no held file is only a task
  log.push(ev(6, 'damir', 'prompt', { task_hint: 'add a settings page' }));
  assert.equal(fold(state, reading(log), 7000).events.filter((e) => e.mark).length, 2);
});
