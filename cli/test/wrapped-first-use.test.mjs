// When the person started with agents: the reader of Claude Code's config
// (two top-level dates and nothing else), the period fields computeWrapped
// makes of it and the cover's line for each case.
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { firstUse, claudeConfigFiles } from '../wrapped/sources/first-use.mjs';
import { computeWrapped } from '../wrapped/metrics.mjs';
import { sampleData } from '../wrapped/sample.mjs';
import { render as renderCover, subtitle } from '../wrapped/glow/cover.mjs';
import { render as renderTokens } from '../wrapped/glow/tokens.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'agentmash.mjs');
const FIXTURE_HOME = path.join(HERE, 'fixtures', 'wrapped', 'home');

const SECRET = 'sk-ant-first-use-secret-9f2c';
const NOW = new Date(2026, 11, 6, 12).getTime();
const at = (y, mo, d, h = 12) => new Date(y, mo - 1, d, h).getTime();
const tok = (n) => ({ input: n, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 });
const ev = (t, n = 100, session = 's1') => ({ agent: 'claude-code', t, session, model: 'claude-opus-5-5', tokens: tok(n) });

function home(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-first-use-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return dir;
}
const envOf = (dir, vars = {}) => ({ home: dir, platform: /** @type {NodeJS.Platform} */ ('darwin'), vars });

test('the reader takes the earliest of the two dates, across every config file', (t) => {
  const a = home({ '.claude.json': { claudeCodeFirstTokenDate: '2026-01-09T05:34:09.521508Z', firstStartTime: '2026-02-25T13:34:29.862Z' } });
  const b = home({ '.claude.json': { claudeCodeFirstTokenDate: '2026-05-02T10:00:00Z', firstStartTime: '2026-03-14T08:00:00.000Z' } });
  const extra = home({ '.claude.json': { firstStartTime: '2025-11-30T09:00:00.000Z' } });
  t.after(() => [a, b, extra].forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  assert.equal(firstUse(envOf(a), NOW), Date.parse('2026-01-09T05:34:09.521Z'), 'the first token');
  assert.equal(firstUse(envOf(b), NOW), Date.parse('2026-03-14T08:00:00.000Z'), 'the first start');
  // a $CLAUDE_CONFIG_DIR entry's .claude.json counts beside ~/.claude.json
  assert.ok(claudeConfigFiles(envOf(a, { CLAUDE_CONFIG_DIR: extra })).includes(path.join(extra, '.claude.json')));
  assert.equal(firstUse(envOf(a, { CLAUDE_CONFIG_DIR: ` ${extra} ` }), NOW), Date.parse('2025-11-30T09:00:00.000Z'));
});

test('the reader ignores junk: no file, not JSON, odd values and dates in the future', (t) => {
  const dirs = [];
  const with_ = (config) => {
    const dir = home({ '.claude.json': config });
    dirs.push(dir);
    return firstUse(envOf(dir), NOW);
  };
  t.after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  const empty = home();
  dirs.push(empty);
  assert.equal(firstUse(envOf(empty), NOW), null, 'no config');
  assert.equal(with_('{"firstStartTime": "2026-01-0'), null, 'cut short');
  assert.equal(with_('[]'), null, 'an array');
  assert.equal(with_('null'), null, 'null');
  for (const junk of [1767936849521, '', 'yesterday', 'Jan 9, 2026', '2026-13-45T00:00:00Z', '2099-01-01T00:00:00Z', null, { date: '2026-01-09' }, ['2026-01-09'], true]) {
    assert.equal(with_({ claudeCodeFirstTokenDate: junk, firstStartTime: junk }), null, JSON.stringify(junk));
  }
  assert.equal(with_({ claudeCodeFirstTokenDate: '2099-01-01T00:00:00Z', firstStartTime: '2026-02-25T13:34:29.862Z' }), Date.parse('2026-02-25T13:34:29.862Z'), 'a future date is left out, the other kept');
});

test('no other key is read: an earlier date elsewhere is ignored and the secret never leaves', (t) => {
  const config = {
    oauthAccount: { emailAddress: `${SECRET}@example.com`, accountUuid: SECRET, createdAt: '2024-01-01T00:00:00Z' },
    primaryApiKey: SECRET,
    userID: SECRET,
    firstTokenDate: '2024-02-02T00:00:00Z',
    projects: { [`/Users/me/${SECRET}`]: { firstStartTime: '2024-03-03T00:00:00Z', lastCost: 9 } },
    claudeCodeFirstTokenDate: '2026-01-09T05:34:09.521508Z',
    firstStartTime: '2026-02-25T13:34:29.862Z',
  };
  const dir = home({ '.claude.json': config });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const t0 = firstUse(envOf(dir), NOW);
  assert.equal(t0, Date.parse('2026-01-09T05:34:09.521Z'), 'only the two top-level keys count');
  const d = computeWrapped({ events: [ev(at(2026, 4, 17)), ev(at(2026, 11, 1))], startDay: '2026-01-01', endDay: '2026-12-06', now: NOW, seed: 'test', firstUse: t0 });
  assert.ok(!JSON.stringify(d).includes(SECRET), 'not in the data');
  assert.ok(!renderCover(d).includes(SECRET), 'not on the cover');
});

test('end to end: the run reads the config only for the date, and the secret is nowhere in what it prints', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-first-use-home-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(FIXTURE_HOME, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ primaryApiKey: SECRET, oauthAccount: { emailAddress: SECRET }, claudeCodeFirstTokenDate: '2026-01-09T05:34:09.521508Z' }));
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, NO_COLOR: '1', AGENTMASH_HOME: path.join(dir, '.agentmash'), AGENTMASH_DISABLE: '1', AGENTMASH_TELEMETRY: '0' };
  for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME']) delete env[k];
  const r = spawnSync(process.execPath, [BIN, 'wrapped', '--yes', '--json', '--no-words', '--since', '2026-01-01'], { env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!(r.stdout + r.stderr).includes(SECRET));
  const data = JSON.parse(r.stdout);
  // the fixture's data starts Feb 27, the config's first token is Jan 9 (Jan 1 of a later year's story)
  assert.ok(data.period.firstUse, 'the first use reached the period');
  assert.ok(data.period.firstUse < data.period.start);
});

const run = (firstUseMs, events = [ev(at(2026, 4, 17, 10)), ev(at(2026, 11, 1))]) =>
  computeWrapped({ events, startDay: '2026-01-01', endDay: '2026-12-06', now: NOW, seed: 'test', firstUse: firstUseMs });

test('computeWrapped: the first use when earlier than the data, Jan 1 and allYear when before the year', () => {
  const before = run(at(2026, 1, 9, 0));
  assert.equal(before.period.start, '2026-04-17');
  assert.equal(before.period.firstUse, '2026-01-09');
  assert.equal(before.period.firstUseLabel, 'Jan 9');
  assert.equal(before.period.allYear, false);

  const lastYear = run(at(2025, 11, 2));
  assert.equal(lastYear.period.firstUse, '2026-01-01');
  assert.equal(lastYear.period.firstUseLabel, 'Jan 1');
  assert.equal(lastYear.period.allYear, true);

  for (const [what, ms] of [
    ['none', null],
    ['undefined', undefined],
    ['the same day as the data', at(2026, 4, 17, 1)],
    ['after the data begins', at(2026, 5, 1)],
  ]) {
    const d = run(ms);
    assert.equal(d.period.firstUse, null, what);
    assert.equal(d.period.firstUseLabel, null, what);
    assert.equal(d.period.allYear, false, what);
  }
  // made in January with --since of the year before: the year is the one the story starts in
  const story = (firstUseMs, startDay = '2026-01-01', events = [ev(at(2026, 4, 17)), ev(at(2027, 1, 2))]) =>
    computeWrapped({ events, startDay, endDay: '2027-01-03', now: at(2027, 1, 3), seed: 'test', firstUse: firstUseMs }).period;
  assert.deepEqual([story(at(2026, 1, 9)).firstUse, story(at(2026, 1, 9)).firstUseLabel, story(at(2026, 1, 9)).allYear], ['2026-01-09', 'Jan 9, 2026', false]);
  assert.deepEqual([story(at(2025, 11, 2)).firstUse, story(at(2025, 11, 2)).allYear], ['2026-01-01', true]);
  const fresh = story(at(2026, 1, 9), '2027-01-01', [ev(at(2027, 1, 2))]);
  assert.deepEqual([fresh.firstUse, fresh.firstUseLabel, fresh.allYear], ['2027-01-01', 'Jan 1', true]);
  const without = computeWrapped({ events: [ev(at(2026, 4, 17))], startDay: '2026-01-01', endDay: '2026-12-06', now: NOW, seed: 'test' });
  assert.equal(without.period.firstUse, null, 'no firstUse passed');
  assert.equal(without.period.allYear, false);
});

test('the tokens story names the cover\u2019s date, not the day its token counts begin', () => {
  const d = (extra) => {
    const data = sampleData();
    data.period = { ...data.period, start: '2026-04-17', days: 234, short: true, sinceLabel: 'Apr 17', tokensSince: '2026-05-19', tokensSinceLabel: 'May 19', ...extra };
    return data;
  };
  const lead = (data) => renderTokens(data).match(/since [A-Z][a-z]{2} \d+ you burned|this year you burned/)?.[0];
  assert.equal(lead(d({ firstUse: '2026-01-09', firstUseLabel: 'Jan 9' })), 'since Jan 9 you burned');
  assert.equal(lead(d({ firstUse: '2026-01-01', firstUseLabel: 'Jan 1', allYear: true })), 'this year you burned');
  assert.equal(lead(d({})), 'since Apr 17 you burned');
  assert.equal(lead(d({ short: false, firstUse: '2026-01-02', firstUseLabel: 'Jan 2' })), 'this year you burned');
  for (const extra of [{ firstUse: '2026-01-09', firstUseLabel: 'Jan 9' }, {}]) assert.doesNotMatch(renderTokens(d(extra)), /May 19/);
});

test('the cover: the year, since the first use, or since the data', () => {
  const p = (extra) => ({ ...sampleData().period, start: '2026-04-17', days: 234, short: true, sinceLabel: 'Apr 17', ...extra });
  assert.equal(subtitle(p({ firstUse: '2026-01-09', firstUseLabel: 'Jan 9' })), 'with agents since Jan 9');
  assert.equal(subtitle(p({ firstUse: '2026-01-01', firstUseLabel: 'Jan 1', allYear: true })), 'your year with agents');
  assert.equal(subtitle(p({})), 'your agents since Apr 17');
  assert.equal(subtitle(p({ short: false, firstUse: '2026-01-02', firstUseLabel: 'Jan 2' })), 'your year with agents', 'a long period is the year anyway');
  assert.equal(subtitle(sampleData().period), 'your year with agents', 'the sample');

  // what the cover draws, from computeWrapped's data
  assert.match(renderCover(run(at(2026, 1, 9))), />with agents since Jan 9</);
  assert.match(renderCover(run(at(2025, 6, 1))), />your year with agents</);
  assert.match(renderCover(run(null)), />your agents since Apr 17</);
  assert.match(renderCover(sampleData()), />your year with agents</);
});
