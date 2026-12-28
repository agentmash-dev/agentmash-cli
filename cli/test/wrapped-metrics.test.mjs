// The wrapped metrics: what each slide's numbers mean, with empty data, one
// agent, a streak across a daylight-saving change and events near midnight.
// Runs in New York time (DST starts 2026-03-08, ends 2026-11-01) so local days
// and UTC days differ by five hours, and the tests catch any UTC slip.
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeWrapped, cellsOf, erasOf, runsOf, quartiles, personalityOf, subagentsOf, styleOf, SEQUENCES } from '../wrapped/metrics.mjs';
import { dayOf, addDays, daysBetween, weekOf, dayNumber } from '../wrapped/time.mjs';
import { sampleData } from '../wrapped/sample.mjs';
import { short, commas, pct, plural, hourLabel, clockLabel, durationLabel, rangeLabel, receiptDate, thisYear, word } from '../wrapped/format.mjs';

/** A local wall-clock time in New York, as epoch ms. */
const at = (y, mo, d, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const tok = (n) => ({ input: n, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 });
const ev = (agent, t, n, model = 'claude-opus-5-5', session = 's1') => ({ agent, t, session, model, tokens: tok(n) });
const run = (events, extra = {}) => computeWrapped({ events, startDay: '2026-01-01', endDay: '2026-12-05', now: at(2026, 12, 5), ...extra });

test('format: three significant digits, commas, plurals, labels', () => {
  assert.equal(short(48213906), '48.2M');
  assert.equal(short(1240000000), '1.24B');
  assert.equal(short(132400), '132K');
  assert.equal(short(8701233), '8.7M');
  assert.equal(short(999960), '1M');
  assert.equal(short(999), '999');
  assert.equal(commas(48213906), '48,213,906');
  assert.equal(pct(0.612), '61%');
  assert.equal(pct(0.001), '<1%');
  assert.equal(pct(0), '0%');
  assert.equal(plural(1, 'day'), '1 day');
  assert.equal(plural(47, 'day'), '47 days');
  assert.equal(plural(2, 'switch', 'switches'), '2 switches');
  assert.equal(word(5), 'five');
  assert.equal(word(14), '14');
  assert.equal(hourLabel(3), '3 am');
  assert.equal(hourLabel(15), '3 pm');
  assert.equal(hourLabel(0), 'midnight');
  assert.equal(hourLabel(12), 'noon');
  assert.equal(clockLabel(312), '5:12 am');
  assert.equal(durationLabel((6 * 60 + 12) * 60000), '6h 12m');
  assert.equal(durationLabel((3 * 60 + 5) * 60000), '3h 05m');
  assert.equal(durationLabel(42 * 60000), '42m');
  assert.equal(rangeLabel('2026-01-01', '2026-12-05'), 'jan 1 - dec 5, 2026');
  assert.equal(receiptDate('2026-01-01'), 'JAN 01 2026');
  assert.equal(thisYear({ short: false }), 'this year');
  assert.equal(thisYear({ short: true, sinceLabel: 'Nov 6' }), 'since Nov 6');
});

test('time: local days, DST-proof arithmetic, Monday weeks', () => {
  // 23:30 on Feb 28 in New York is already Mar 1 in UTC: the local day wins
  assert.equal(dayOf(at(2026, 2, 28, 23, 30)), '2026-02-28');
  // the spring-forward day has 23 hours and still is one day
  assert.equal(addDays('2026-03-07', 1), '2026-03-08');
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(daysBetween('2026-03-01', '2026-03-31'), 31);
  assert.equal(daysBetween('2026-10-25', '2026-11-08'), 15);
  assert.equal(weekOf('2026-03-08') - weekOf('2026-03-02'), 0, 'Sunday belongs to the week its Monday starts');
  assert.equal(dayNumber('2026-03-09') - dayNumber('2026-03-08'), 1);
});

test('nothing in the period: null, so the flow can say so and exit', () => {
  assert.equal(run([]), null);
  assert.equal(run([ev('claude-code', at(2025, 12, 30), 100)]), null);
});

test('one agent: shares, sessions, active days and the period start', () => {
  const d = run([ev('claude-code', at(2026, 11, 6, 10), 1000), ev('claude-code', at(2026, 11, 6, 11), 500), ev('claude-code', at(2026, 11, 8, 9), 500, 'claude-opus-5-5', 's2')]);
  assert.equal(d.total.total, 2000);
  assert.equal(d.agents.length, 1);
  assert.equal(d.agents[0].share, 1);
  assert.equal(d.agents[0].sessions, 2);
  assert.equal(d.activeDays, 2);
  assert.equal(d.period.start, '2026-11-06', 'the period starts at the first day with data');
  assert.equal(d.period.short, true);
  assert.equal(d.period.sinceLabel, 'Nov 6');
  assert.equal(d.switches.total, 0);
  assert.equal(d.personality.type, 'loyalist');
});

test('tokens per event include cache reads and every part', () => {
  const e = { agent: 'claude-code', t: at(2026, 3, 1), session: 's', model: 'claude-opus-5-5', tokens: { input: 1, output: 2, cacheWrite: 3, cacheRead: 4, reasoning: 5 } };
  const d = run([e]);
  assert.deepEqual(d.total, { total: 15, input: 1, output: 2, cacheWrite: 3, cacheRead: 4, reasoning: 5 });
});

test('longest session: first to last event, a gap over 30 minutes splits it', () => {
  const d = run([
    ev('codex', at(2026, 5, 1, 9, 0), 1),
    ev('codex', at(2026, 5, 1, 9, 29), 1),
    ev('codex', at(2026, 5, 1, 9, 58), 1),
    ev('codex', at(2026, 5, 1, 11, 0), 1), // 62 minutes later: a new stretch
    ev('codex', at(2026, 5, 1, 11, 10), 1),
  ]);
  assert.equal(d.agents[0].longestSessionMs, 58 * 60000);
});

test('streaks across the spring DST change, the current streak and the runner-up', () => {
  const days = ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-04-01', '2026-04-02', '2026-12-04', '2026-12-05'];
  // late evening events: in UTC most of these fall on the next day
  const events = days.map((day, i) => {
    const [y, m, dd] = day.split('-').map(Number);
    return ev(i % 2 ? 'codex' : 'claude-code', at(y, m, dd, 23, 15), 100 + i);
  });
  const d = run(events);
  assert.equal(d.streaks.longest.days, 5);
  assert.equal(d.streaks.longest.start, '2026-03-06');
  assert.equal(d.streaks.longest.end, '2026-03-10');
  assert.deepEqual(d.streaks.longest.perDay, ['claude-code', 'codex', 'claude-code', 'codex', 'claude-code']);
  assert.equal(d.streaks.current.days, 2);
  assert.equal(d.streaks.runnerUp.days, 2);
  assert.equal(d.activeDays, 9);
});

test('streaks across the fall DST change stay one day per date', () => {
  const events = ['2026-10-31', '2026-11-01', '2026-11-02'].map((day) => {
    const [y, m, dd] = day.split('-').map(Number);
    return ev('claude-code', at(y, m, dd, 0, 30), 10);
  });
  const d = run(events);
  assert.equal(d.streaks.longest.days, 3);
});

test('runs and the current streak when today is still empty', () => {
  assert.deepEqual(runsOf(['2026-01-01', '2026-01-02', '2026-01-04']).map((r) => r.days), [2, 1]);
  const d = run([ev('claude-code', at(2026, 12, 3), 1), ev('claude-code', at(2026, 12, 4), 1)]);
  assert.equal(d.streaks.current.days, 2, 'yesterday still keeps the streak alive');
  const old = run([ev('claude-code', at(2026, 12, 1), 1), ev('claude-code', at(2026, 12, 2), 1)]);
  assert.equal(old.streaks.current, null);
});

test('hours: peak, quietest, night share and the latest night minute, in local time', () => {
  const d = run([
    ev('claude-code', at(2026, 6, 1, 3, 10), 400),
    ev('claude-code', at(2026, 6, 1, 5, 12), 100),
    ev('claude-code', at(2026, 6, 1, 14, 0), 500),
  ]);
  assert.equal(d.hourly.peak, 14);
  assert.equal(d.hourly.nightShare, 0.5);
  assert.equal(d.hourly.latestNightMinute, 5 * 60 + 12);
  assert.equal(d.hourly.tokens.length, 24);
  assert.equal(d.hourly.top[3], 'claude-code');
  assert.equal(d.hourly.top[4], null);
  // among the empty hours, the quietest is the one across the dial from the peak
  assert.equal(d.hourly.quietest, 2);
});

test('switches: every change of agent between consecutive events, per unordered pair', () => {
  const d = run([
    ev('claude-code', at(2026, 7, 1, 9), 1),
    ev('codex', at(2026, 7, 1, 10), 1),
    ev('claude-code', at(2026, 7, 1, 11), 1),
    ev('claude-code', at(2026, 7, 1, 12), 1),
    ev('cursor', at(2026, 7, 1, 13), 1),
  ]);
  assert.equal(d.switches.total, 3);
  assert.deepEqual(d.switches.pairs, [
    { a: 'claude-code', b: 'codex', count: 2 },
    { a: 'claude-code', b: 'cursor', count: 1 },
  ]);
});

test('daily levels come from the quartiles of daily totals', () => {
  const events = [10, 20, 30, 40, 50, 60, 70, 80].map((n, i) => ev('claude-code', at(2026, 2, i + 1), n));
  const d = run(events);
  assert.deepEqual(quartiles([10, 20, 30, 40, 50, 60, 70, 80]), [27.5, 45, 62.5]);
  assert.deepEqual(d.daily.map((x) => x.level), [1, 1, 2, 2, 3, 3, 4, 4]);
});

test('month cells: ten by largest remainder, biggest agent first', () => {
  assert.deepEqual(cellsOf({ 'claude-code': 61, codex: 18, cursor: 11, gemini: 6, antigravity: 4 }), [
    'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code',
    'codex', 'codex', 'cursor', 'gemini',
  ]);
  assert.equal(cellsOf({ codex: 1, cursor: 1, gemini: 1 }).length, 10);
  assert.deepEqual(cellsOf({}), []);
});

test('eras: a one-month blip does not start an era', () => {
  const m = (month, top) => ({ month, top });
  assert.deepEqual(erasOf([m(0, 'cursor'), m(1, 'cursor'), m(2, 'codex'), m(3, 'cursor'), m(4, 'claude-code'), m(5, 'claude-code')]), [
    { agent: 'cursor', from: 0, to: 3 },
    { agent: 'claude-code', from: 4, to: 5 },
  ]);
  assert.deepEqual(erasOf([m(0, 'codex'), m(1, 'cursor'), m(2, 'cursor')]), [{ agent: 'cursor', from: 0, to: 2 }]);
  assert.deepEqual(erasOf([m(5, 'claude-code')]), [{ agent: 'claude-code', from: 5, to: 5 }]);
});

test('the flip day: the first day of the last era its agent led a rolling week', () => {
  const events = [];
  for (let d = 1; d <= 28; d++) events.push(ev('cursor', at(2026, 2, d), 100));
  for (let d = 1; d <= 31; d++) events.push(ev('cursor', at(2026, 3, d), 100));
  for (let d = 1; d <= 30; d++) events.push(ev('claude-code', at(2026, 4, d), d >= 10 ? 300 : 10), ev('cursor', at(2026, 4, d), d < 10 ? 100 : 0));
  for (let d = 1; d <= 31; d++) events.push(ev('claude-code', at(2026, 5, d), 300));
  const data = run(events);
  assert.deepEqual(data.eras.map((e) => e.agent), ['cursor', 'claude-code']);
  // April 1-9: Cursor 100 a day against 10; from the 10th Claude Code 300 a day.
  // The week ending Apr 10: Claude Code 6x10 + 300 = 360 against Cursor's 600;
  // ending Apr 11: 5x10 + 600 = 650 against 500, so the 11th is the flip
  assert.equal(data.flipDay, '2026-04-11');
  assert.equal(data.agents.find((a) => a.id === 'claude-code').monthsWon, 2);
});

test('personality: the first rule that matches, else the nearest threshold', () => {
  const base = { topAgentShare: 0.6, nightShare: 0.1, longestStreak: 10, activeDays: 100, sharesAtFive: 2 };
  assert.equal(personalityOf({ ...base, topAgentShare: 0.9, nightShare: 0.6 }), 'loyalist');
  assert.equal(personalityOf({ ...base, nightShare: 0.45 }), 'night-owl');
  assert.equal(personalityOf({ ...base, longestStreak: 60 }), 'marathoner');
  assert.equal(personalityOf({ ...base, activeDays: 250 }), 'marathoner');
  assert.equal(personalityOf({ ...base, sharesAtFive: 4 }), 'polyglot');
  assert.equal(personalityOf({ ...base, topAgentShare: 0.44 }), 'polyglot');
  // 0.6 share: polyglot misses by (0.6-0.45)/0.45 = .33, loyalist by (.85-.6)/.85 = .29
  assert.equal(personalityOf(base), 'loyalist');
});

test('models: one model through two agents is one model, families add up, unknown agents keep their own logo', () => {
  const d = run([
    ev('claude-code', at(2026, 8, 1), 700, 'claude-sonnet-4-5-20250929'),
    ev('cursor', at(2026, 8, 1, 13), 300, 'claude-sonnet-4-5'),
    ev('cursor', at(2026, 8, 2), 100, 'composer-1'),
    ev('cursor', at(2026, 8, 3), 50, 'grok-code-fast-1'),
  ]);
  const sonnet = d.models.find((m) => m.name === 'Claude Sonnet 4.5');
  assert.equal(sonnet.tokens, 1000);
  assert.equal(sonnet.topAgent, 'claude-code');
  assert.deepEqual(d.families.map((f) => [f.name, f.logo]), [['Claude', 'claude'], ['Composer', 'cursor'], ['Grok Code Fast 1', 'cursor']]);
});

test('an agent counted for sessions only stays out of shares and comes last', () => {
  const d = run([ev('claude-code', at(2026, 9, 1), 100), { agent: 'antigravity', t: at(2026, 9, 2), session: 'c1', model: '', tokens: null }]);
  assert.deepEqual(d.agents.map((a) => [a.id, a.tokens, a.share]), [['claude-code', 100, 1], ['antigravity', null, 0]]);
  assert.equal(d.agents[1].sessions, 1);
  assert.equal(d.activeDays, 2);
});

test('hourless days from the stats cache count for days and totals, never for hours or switches', () => {
  const d = run([ev('claude-code', at(2026, 1, 10, 9), 100), { ...ev('claude-code', at(2026, 1, 5, 12), 400), hourless: true, session: '' }]);
  assert.equal(d.total.total, 500);
  assert.equal(d.activeDays, 2);
  assert.equal(d.hourly.tokens.reduce((s, v) => s + v, 0), 100);
  assert.equal(d.agents[0].sessions, 1);
});

test('the rest weekday is the one with the most days off', () => {
  // active every day but Sundays in March
  const events = [];
  for (let day = 1; day <= 31; day++) if (new Date(2026, 2, day).getDay() !== 0) events.push(ev('claude-code', at(2026, 3, day), 10));
  const d = computeWrapped({ events, startDay: '2026-03-01', endDay: '2026-03-31', now: at(2026, 3, 31) });
  assert.equal(d.restWeekday, 0);
});

test('hours with agents: every session piece first to last, summed, hourless days adding nothing', () => {
  const d = run([
    // s1: 9:00 to 9:58, then 62 minutes later a piece from 11:00 to 11:10
    ev('codex', at(2026, 5, 1, 9, 0), 1),
    ev('codex', at(2026, 5, 1, 9, 29), 1),
    ev('codex', at(2026, 5, 1, 9, 58), 1),
    ev('codex', at(2026, 5, 1, 11, 0), 1),
    ev('codex', at(2026, 5, 1, 11, 10), 1),
    // a second session the same morning, 30 minutes exactly between its events: one piece of 1:00
    ev('claude-code', at(2026, 5, 1, 9, 0), 1, 'claude-opus-5-5', 's2'),
    ev('claude-code', at(2026, 5, 1, 9, 30), 1, 'claude-opus-5-5', 's2'),
    ev('claude-code', at(2026, 5, 1, 10, 0), 1, 'claude-opus-5-5', 's2'),
    // one event alone spans nothing, and a stats-cache day has no time at all
    ev('claude-code', at(2026, 6, 1, 9, 0), 1, 'claude-opus-5-5', 's3'),
    { ...ev('claude-code', at(2026, 1, 5, 12), 400), hourless: true, session: '' },
  ]);
  // 58 + 10 + 60 minutes
  assert.equal(d.hours, Math.round((128 / 60) * 10) / 10);
  assert.equal(d.hours, 2.1);
});

test('hours: sessions of two agents with the same id stay apart', () => {
  const d = run([ev('codex', at(2026, 5, 1, 9, 0), 1, 'gpt-5.5', 'same'), ev('codex', at(2026, 5, 1, 10, 0), 1, 'gpt-5.5', 'same'), ev('claude-code', at(2026, 5, 1, 9, 20), 1, 'claude-opus-5-5', 'same')]);
  // codex: 9:00 and 10:00 are 60 minutes apart, two pieces of 0; claude alone: 0
  assert.equal(d.hours, 0);
});

test('subagents: counts by type, most first, the crew agent launched most under either name', () => {
  const crew = new Set(['snag-debugger', 'gavel-reviewer']);
  const s = subagentsOf(
    ['general-purpose', 'Explore', 'general-purpose', 'agentmash-crew:gavel-reviewer', 'agentmash-crew:snag-debugger', 'snag-debugger', 'gavel-reviewer', 'agentmash-crew:snag-debugger', 'my-own-agent'],
    crew
  );
  assert.equal(s.total, 9);
  assert.deepEqual(s.types.slice(0, 3), [
    { type: 'agentmash-crew:snag-debugger', count: 2 },
    { type: 'general-purpose', count: 2 },
    { type: 'Explore', count: 1 },
  ]);
  assert.equal(s.types.reduce((n, t) => n + t.count, 0), 9);
  // snag: 2 from the plugin and 1 bare; gavel: 1 and 1
  assert.deepEqual(s.crewTop, { id: 'snag-debugger', name: 'snag', count: 3 });
});

test('subagents: a bare name counts for the crew only when the crew has that agent; none, no crew top', () => {
  assert.equal(subagentsOf(['general-purpose', 'snag-debugger'], new Set()).crewTop, null);
  assert.deepEqual(subagentsOf([], new Set()), { total: 0, types: [], crewTop: null });
  // a tie goes to the id first in the alphabet, the same every run
  assert.deepEqual(subagentsOf(['agentmash-crew:tally-planner', 'agentmash-crew:batch-ml'], new Set()).crewTop, { id: 'batch-ml', name: 'batch', count: 1 });
  // the shipped bundle lists the crew, so a bare crew id counts without a set handed in
  assert.deepEqual(subagentsOf(['scout-explorer']).crewTop, { id: 'scout-explorer', name: 'scout', count: 1 });
});

test('style: the same seed always picks the same of the seven sequences', () => {
  for (const seed of ['damir', 'someone-else', 'me@my-mac', '']) {
    const s = styleOf(seed);
    assert.deepEqual(styleOf(seed), s);
    assert.ok(SEQUENCES.some((q) => q.join() === s.join()), seed);
    assert.equal(s.length, 3);
  }
  // spread over the sequences, not stuck on one
  const seen = new Set(Array.from({ length: 200 }, (_, i) => styleOf(`person-${i}`).join()));
  assert.equal(seen.size, 7);
  // the story takes the GitHub login, whatever its case, and an explicit seed over it
  const e = [ev('claude-code', at(2026, 3, 1), 10)];
  assert.deepEqual(run(e, { user: 'Damir' }).style, styleOf('damir'));
  assert.deepEqual(run(e, { user: 'damir', seed: 'x' }).style, styleOf('x'));
  assert.deepEqual(run(e).style, run(e).style);
});

test('the new fields default to nothing counted: no launches, no words, no agentmash numbers', () => {
  const d = run([ev('claude-code', at(2026, 3, 1), 10)]);
  assert.deepEqual(d.subagents, { total: 0, types: [], crewTop: null });
  assert.equal(d.words, null);
  assert.equal(d.agentmash, null);
  const words = { top: { word: 'please', count: 2 }, phrases: [], prompts: 2 };
  const with_ = run([ev('claude-code', at(2026, 3, 1), 10)], { launches: ['Explore'], words, agentmash: { collisions: 1, chatMentions: 2 } });
  assert.equal(with_.subagents.total, 1);
  assert.deepEqual(with_.words, words);
  assert.deepEqual(with_.agentmash, { collisions: 1, chatMentions: 2 });
});

test("the sample holds every field the metrics compute, the new ones at the design's values", () => {
  const d = sampleData();
  assert.deepEqual(Object.keys(d).sort(), Object.keys(run([ev('claude-code', at(2026, 3, 1), 10)])).sort());
  assert.equal(d.hours, 1847);
  assert.equal(d.subagents.total, 9384);
  assert.equal(d.subagents.types.reduce((n, t) => n + t.count, 0), 9384);
  assert.deepEqual(d.subagents.crewTop, { id: 'snag-debugger', name: 'snag', count: 1204 });
  assert.deepEqual(subagentsOf(d.subagents.types.flatMap((t) => Array(t.count).fill(t.type)), new Set()), d.subagents, 'the sample is what the metrics would make of its launches');
  assert.deepEqual(d.words, { top: { word: 'please', count: 6203 }, phrases: [{ text: 'redo it', count: 2047 }, { text: 'make it pretty', count: 1284 }, { text: 'nah, i hate it', count: 612 }], prompts: 41802 });
  assert.deepEqual(d.agentmash, { collisions: 312, chatMentions: 1206 });
  assert.deepEqual(d.style, ['bars', 'bands', 'cards']);
  assert.ok(SEQUENCES.some((q) => q.join() === d.style.join()));
});
