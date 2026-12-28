// wrapped and Claude Code's own config (~/.claude.json), which keeps each
// project's last session after its transcript is deleted
// (cli/wrapped/sources/claude.mjs readConfigSessions): an addition to the
// transcripts, the ledger and the prompt log, never in place of them. A
// session counts once, the config adds only the ones nobody else has, and its
// text never leaves the reader.
process.env.TZ = 'UTC';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as claude from '../wrapped/sources/claude.mjs';
import { parseLedger, ledgerSessions } from '../wrapped/sources/ledger.mjs';
import { logEvents } from '../wrapped/sources/logs.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'agentmash.mjs');
const YEAR = { start: Date.UTC(2026, 0, 1), end: Date.UTC(2027, 0, 1) };
const MIN = 60_000;
const at = (iso) => Date.parse(iso);
const SECRET = 'SECRET-FIRST-PROMPT';
const usage = (i, o, w, r) => ({ inputTokens: i, outputTokens: o, cacheCreationInputTokens: w, cacheReadInputTokens: r, costUSD: 1.5, webSearchRequests: 0 });
const totalOf = (t) => t.input + t.output + t.cacheWrite + t.cacheRead + t.reasoning;

/**
 * A home with one transcript (s-here), a ledger line (s-ledger), a prompt log
 * and a config whose projects' last sessions are: s-here and s-ledger (both
 * had elsewhere), s-gone and s-long (their transcripts deleted), s-legacy (the
 * older lastSessionModified and lastTotal* fields), s-zero (no tokens) and
 * s-2025 (last year).
 */
function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-claude-config-'));
  const project = path.join(dir, '.claude', 'projects', '-Users-me-app');
  fs.mkdirSync(project, { recursive: true });
  const assistant = (id, ts) =>
    JSON.stringify({
      type: 'assistant',
      sessionId: 's-here',
      message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text: '<reply>' }], usage: { input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: 1000, cache_read_input_tokens: 10000 } },
      requestId: `r-${id}`,
      timestamp: ts,
    });
  fs.writeFileSync(path.join(project, 's-here.jsonl'), `${assistant('m1', '2026-11-20T10:00:00.000Z')}\n${assistant('m2', '2026-11-20T10:10:00.000Z')}\n`);

  const entry = (o) => ({ allowedTools: [], lastSessionFirstPrompt: `${SECRET} ${o.lastSessionId}`, lastCost: 1.5, exampleFiles: [`${SECRET}.ts`], ...o });
  const config = {
    numStartups: 3,
    projects: {
      '/Users/me/app': entry({ lastSessionId: 's-here', lastStartTime: at('2026-11-20T09:59:00Z'), lastDuration: 15 * MIN, lastModelUsage: { 'claude-opus-5-5': usage(999999, 0, 0, 0) } }),
      '/Users/me/old': entry({
        lastSessionId: 's-gone',
        lastStartTime: at('2026-08-10T10:00:00Z'),
        lastDuration: 20 * MIN,
        lastModelUsage: { 'claude-opus-5-5': usage(5, 50, 500, 5000), 'claude-haiku-4-5-20251001': usage(1, 10, 100, 1000) },
        lastTotalInputTokens: 6,
        lastTotalOutputTokens: 60,
        lastTotalCacheCreationInputTokens: 600,
        lastTotalCacheReadInputTokens: 6000,
      }),
      '/Users/me/ledgered': entry({ lastSessionId: 's-ledger', lastStartTime: at('2026-09-01T10:00:00Z'), lastDuration: 10 * MIN, lastModelUsage: { 'claude-opus-5-5': usage(7777, 0, 0, 0) } }),
      '/Users/me/legacy': entry({
        lastSessionId: 's-legacy',
        lastSessionModified: at('2026-07-01T12:30:00Z'),
        lastDuration: 30 * MIN,
        lastTotalInputTokens: 2,
        lastTotalOutputTokens: 20,
        lastTotalCacheCreationInputTokens: 200,
        lastTotalCacheReadInputTokens: 2000,
      }),
      // open for two days: its events fall on Aug 1 and Aug 4, a prompt typed into it on Aug 2
      '/Users/me/long': entry({ lastSessionId: 's-long', lastStartTime: at('2026-08-01T22:00:00Z'), lastDuration: 50 * 60 * MIN, lastModelUsage: { 'claude-opus-5-5': usage(4444, 0, 0, 0) } }),
      '/Users/me/empty': entry({ lastSessionId: 's-zero', lastStartTime: at('2026-08-15T10:00:00Z'), lastDuration: MIN, lastModelUsage: {} }),
      '/Users/me/lastyear': entry({ lastSessionId: 's-2025', lastStartTime: at('2025-06-01T10:00:00Z'), lastDuration: MIN, lastModelUsage: { 'claude-opus-5-5': usage(1, 1, 1, 1) } }),
      '/Users/me/never': { allowedTools: [] },
    },
  };
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify(config, null, 2));

  // agentmash's usage ledger has s-ledger, with its own count
  const q = at('2026-09-01T10:00:00Z');
  fs.mkdirSync(path.join(dir, '.agentmash'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.agentmash', 'usage.jsonl'),
    `${JSON.stringify({ v: 1, agent: 'claude-code', session: 's-ledger', day: '2026-09-01', first: q, last: q + 10 * MIN, marks: [[q, 'claude-opus-5-5', 300, 0, 0, 0, 0]] })}\n`
  );

  // the prompt log: one before every session, one inside s-long, two inside s-gone, one between the config's and the ledger's, one a transcript covers
  const prompt = (iso) => JSON.stringify({ display: `${SECRET} typed`, pastedContents: {}, timestamp: at(iso), project: '/Users/me/old' });
  const logged = ['2026-06-15T09:00:00Z', '2026-08-02T12:00:00Z', '2026-08-10T10:05:00Z', '2026-08-10T10:15:00Z', '2026-08-20T09:00:00Z', '2026-11-20T10:05:00Z'];
  fs.writeFileSync(path.join(dir, '.claude', 'history.jsonl'), `${logged.map(prompt).join('\n')}\n`);
  return dir;
}

const envOf = (dir) => ({ home: dir, platform: 'darwin', vars: { AGENTMASH_HOME: dir } });

test('the config gives each last session with tokens: one event per model at its end, one with no tokens at its start, inside the period', () => {
  const dir = home();
  try {
    const events = claude.readConfigSessions(envOf(dir), YEAR);
    const bySession = {};
    for (const e of events) (bySession[e.session] ??= []).push(e);
    assert.deepEqual(Object.keys(bySession).sort(), ['s-gone', 's-here', 's-ledger', 's-legacy', 's-long'], 'no tokens and last year are left out');
    assert.ok(events.every((e) => e.agent === 'claude-code' && e.fromConfig === true));
    assert.deepEqual(
      bySession['s-gone'].map((e) => [e.t, e.model, e.tokens]),
      [
        [at('2026-08-10T10:00:00Z'), '', null],
        [at('2026-08-10T10:20:00Z'), 'claude-opus-5-5', { input: 5, output: 50, cacheWrite: 500, cacheRead: 5000, reasoning: 0 }],
        [at('2026-08-10T10:20:00Z'), 'claude-haiku-4-5-20251001', { input: 1, output: 10, cacheWrite: 100, cacheRead: 1000, reasoning: 0 }],
      ]
    );
    // the older field is the end, and without lastModelUsage the totals stand in, with no model
    assert.deepEqual(
      bySession['s-legacy'].map((e) => [e.t, e.model, e.tokens && totalOf(e.tokens)]),
      [
        [at('2026-07-01T12:00:00Z'), '', null],
        [at('2026-07-01T12:30:00Z'), '', 2222],
      ]
    );
    // a period that ends before the session did keeps its start alone
    const early = claude.readConfigSessions(envOf(dir), { start: YEAR.start, end: at('2026-08-10T10:10:00Z') });
    assert.deepEqual(
      early.filter((e) => e.session === 's-gone').map((e) => e.tokens),
      [null]
    );
    // under $CLAUDE_CONFIG_DIR, its .claude.json too, each session once
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-claude-config-dir-'));
    try {
      fs.copyFileSync(path.join(dir, '.claude.json'), path.join(other, '.claude.json'));
      const both = claude.readConfigSessions({ ...envOf(dir), vars: { CLAUDE_CONFIG_DIR: other } }, YEAR);
      assert.equal(both.length, events.length);
      fs.rmSync(path.join(dir, '.claude.json'));
      assert.equal(claude.readConfigSessions({ ...envOf(dir), vars: { CLAUDE_CONFIG_DIR: other } }, YEAR).length, events.length);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a broken or missing config gives nothing and never throws', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-claude-config-bad-'));
  try {
    assert.deepEqual(claude.readConfigSessions(envOf(dir), YEAR), []);
    for (const text of ['{"projects":', 'null', '[]', '{"projects":null}', '{"projects":{"/x":null,"/y":{"lastSessionId":7},"/z":{"lastSessionId":"s","lastStartTime":"x"}}}']) {
      fs.writeFileSync(path.join(dir, '.claude.json'), text);
      assert.deepEqual(claude.readConfigSessions(envOf(dir), YEAR), []);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('only the sessions nobody else has are added: a transcript’s, a subagent’s, the ledger’s or a stats-cache day’s keep their own', () => {
  const t = at('2026-08-10T10:00:00Z');
  const ev = (session, dt, tokens) => ({ agent: 'claude-code', t: t + dt, session, model: 'm', tokens, fromConfig: true });
  const tok = { input: 1, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 };
  const events = [ev('a', 0, null), ev('a', MIN, tok), ev('b', 0, null), ev('b', MIN, tok), ev('c', 2 * 86_400_000, tok)];
  assert.deepEqual(
    claude.configOnly(events, new Set(['b'])).map((e) => e.session),
    ['a', 'a', 'c']
  );
  // the stats cache counted the day c ended on: all of c goes, a stays
  assert.deepEqual(
    claude.configOnly(events, new Set(['b']), new Set(['2026-08-12'])).map((e) => e.session),
    ['a', 'a']
  );
});

test('the prompt log’s events inside a config session become that session’s, not a session of their own; the ones outside stay as they were', () => {
  const span = [
    { session: 'g', t: at('2026-08-10T10:00:00Z'), tokens: null },
    { session: 'g', t: at('2026-08-10T10:20:00Z'), tokens: {} },
  ];
  const logged = logEvents('claude-code', [at('2026-08-10T09:59:00Z'), at('2026-08-10T10:00:00Z'), at('2026-08-10T10:15:00Z'), at('2026-08-10T10:20:00Z'), at('2026-08-10T10:21:00Z')], Infinity);
  const got = claude.intoConfig(logged, span);
  assert.deepEqual(
    got.map((e) => [e.t, e.session]),
    [
      [at('2026-08-10T09:59:00Z'), 'claude-code-log-1'],
      [at('2026-08-10T10:00:00Z'), 'g'],
      [at('2026-08-10T10:15:00Z'), 'g'],
      [at('2026-08-10T10:20:00Z'), 'g'],
      [at('2026-08-10T10:21:00Z'), 'claude-code-log-1'],
    ]
  );
  assert.ok(got.every((e) => e.fromLog && e.tokens === null));
  assert.equal(claude.intoConfig(logged, []), logged);
});

test('detection counts the config’s sessions only it has, once, beside the transcripts, the ledger and the prompt log', () => {
  const dir = home();
  try {
    const env = envOf(dir);
    const ledger = parseLedger(fs.readFileSync(path.join(dir, '.agentmash', 'usage.jsonl'), 'utf8'));
    const found = claude.detect(env, YEAR, ledgerSessions(ledger, 'claude-code', YEAR));
    // s-here, s-ledger, s-gone, s-long and s-legacy, and the logged runs of Jun 15 and Aug 20 (Aug 2's is s-long's, Aug 10's s-gone's)
    assert.equal(found.sessions, 7);
    assert.equal(found.since, at('2026-06-15T09:00:00Z'));
    assert.ok(!JSON.stringify(found).includes(SECRET));
    // with no config, the three it alone has are gone and Aug 2's and Aug 10's prompts are runs of their own again
    fs.rmSync(path.join(dir, '.claude.json'));
    assert.equal(claude.detect(env, YEAR, ledgerSessions(ledger, 'claude-code', YEAR)).sessions, 6);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** `npx agentmash wrapped --yes` in a home, Claude Code's story asked for. */
function wrapped(dir, args = ['--json']) {
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, NO_COLOR: '1', AGENTMASH_HOME: dir, TZ: 'UTC', AGENTMASH_TELEMETRY: '0' };
  for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'AGENTMASH_DISABLE']) delete env[k];
  const r = spawnSync(process.execPath, [BIN, 'wrapped', '--yes', '--no-words', '--since', '2026-01-01', ...args], { env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return r;
}

test('wrapped adds the config’s sessions nobody else has, gives them the logged prompts inside them, and the found line says as much', () => {
  const dir = home();
  try {
    const r = wrapped(dir);
    const data = JSON.parse(r.stdout);
    const cc = data.agents.find((a) => a.id === 'claude-code');
    // the transcript's two messages, the ledger's 300, s-gone's two models, s-long's and s-legacy's totals; never the config's s-here or s-ledger
    assert.equal(cc.tokens, 2 * 11110 + 300 + 5555 + 1111 + 4444 + 2222);
    // the five, and the logged runs of Jun 15 and Aug 20: Aug 2's prompt is s-long's and Aug 10's are s-gone's, not sessions of their own
    assert.equal(cc.sessions, 7);
    assert.equal(cc.firstDay, '2026-06-15');
    assert.equal(data.period.tokensSince, '2026-07-01');
    // Aug 2 has only the prompt typed into s-long, and stays a day of the story
    assert.ok(data.daily.some((d) => d.date === '2026-08-02' && 'claude-code' in d.byAgent));
    // s-legacy's 30 minutes, s-gone's 20, s-here's and s-ledger's 10; s-long's start and end are more than 30 minutes from anything
    assert.equal(cc.longestSessionMs, 30 * MIN);
    assert.equal(data.hours, Math.round((70 * MIN) / 360000) / 10);
    assert.deepEqual(
      data.models.map((m) => [m.id, m.tokens]).sort(),
      [
        ['claude-haiku-4-5', 1111],
        ['claude-opus-5-5', 2 * 11110 + 300 + 5555 + 4444],
      ]
    );
    assert.match(cc.source, /~\/\.claude\.json$/);
    assert.match(r.stderr, /Claude Code\s+7 sessions since Jun(e)? 15/);
    assert.ok(!r.stdout.includes(SECRET) && !r.stderr.includes(SECRET));

    // the story's files carry none of the config's text either
    const out = path.join(dir, 'story');
    const story = wrapped(dir, ['--no-open', '--out', out]);
    assert.ok(!story.stdout.includes(SECRET) && !story.stderr.includes(SECRET));
    for (const f of ['index.html', 'data.json']) assert.ok(!fs.readFileSync(path.join(out, f), 'utf8').includes(SECRET), f);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
