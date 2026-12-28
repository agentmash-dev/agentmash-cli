// wrapped and the usage ledger agentmash's hooks keep (hooks/usage_ledger.mjs,
// cli/wrapped/sources/ledger.mjs): its lines merged per session, quarter hour
// and model, its sessions turned into events, and those merged with what the
// agents' own files still hold, so a session whose files are gone is counted
// and none is counted twice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseLedger, ledgerEvents, mergeLedger, ledgerSessions, ledgerFile } from '../wrapped/sources/ledger.mjs';
import * as claude from '../wrapped/sources/claude.mjs';
import * as codex from '../wrapped/sources/codex.mjs';
import * as gemini from '../wrapped/sources/gemini.mjs';
import { recordUsage } from '../../hooks/usage_ledger.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'agentmash.mjs');
const FIXTURE_HOME = path.join(HERE, 'fixtures', 'wrapped', 'home');
const YEAR = { start: Date.UTC(2026, 0, 1), end: Date.UTC(2027, 0, 1) };
const Q = 15 * 60_000;
const at = (iso) => Date.parse(iso);
const tokens = (input, output = 0, cacheWrite = 0, cacheRead = 0, reasoning = 0) => ({ input, output, cacheWrite, cacheRead, reasoning });
const totalOf = (t) => t.input + t.output + t.cacheWrite + t.cacheRead + t.reasoning;
const line = (o) => JSON.stringify({ v: 1, day: '2026-02-01', model: '', tokens: tokens(0), ...o });

test('lines merge per session, quarter hour and model: the largest count stands, a copy changes nothing', () => {
  const q1 = at('2026-02-01T10:00:00Z');
  const q2 = q1 + Q;
  const text = [
    line({ agent: 'claude-code', session: 's1', first: q1 + 60_000, last: q1 + 120_000, marks: [[q1, 'opus', 1, 10, 100, 1000, 0]] }),
    // the next turn: the same quarter hour with its whole count so far, and a new one
    line({ agent: 'claude-code', session: 's1', first: q1 + 60_000, last: q2 + 60_000, marks: [[q1, 'opus', 2, 20, 200, 2000, 0], [q2, 'sonnet', 1, 1, 1, 1, 1]] }),
    // a stale copy of the first line, written late
    line({ agent: 'claude-code', session: 's1', first: q1 + 60_000, last: q1 + 120_000, marks: [[q1, 'opus', 1, 10, 100, 1000, 0]] }),
    '{"v":1,"agent":"claude-code","session":"s1","first":',
    'not json',
    JSON.stringify({ v: 2, agent: 'claude-code', session: 's1', first: 0, last: 0, marks: [[q1, 'opus', 9e9, 0, 0, 0, 0]] }),
    line({ agent: 'codex', session: 'c1', first: q1, last: q1, marks: [[q1, 'gpt-5.5', 5, 0, 0, 0, 0]] }),
  ].join('\n');
  const ledger = parseLedger(text);
  assert.deepEqual([...ledger.keys()], ['claude-code\u0000s1', 'codex\u0000c1']);
  const s1 = ledger.get('claude-code\u0000s1');
  assert.equal(s1.first, q1 + 60_000);
  assert.equal(s1.last, q2 + 60_000);
  assert.deepEqual(s1.marks.get(`${q1}|opus`).parts, [2, 20, 200, 2000, 0]);
  assert.deepEqual(s1.marks.get(`${q2}|sonnet`).parts, [1, 1, 1, 1, 1]);
});

test('a session’s events: each quarter hour in its own hour, the first at the first event, a moment with no tokens at the last', () => {
  const q1 = at('2026-02-01T10:00:00Z');
  const [s] = parseLedger(
    line({ agent: 'claude-code', session: 's1', first: q1 + 300_000, last: q1 + 5 * Q + 60_000, marks: [[q1, 'opus', 1, 0, 0, 0, 0], [q1 + 4 * Q, 'opus', 2, 0, 0, 0, 0]] })
  ).values();
  const events = ledgerEvents(s, YEAR);
  assert.deepEqual(
    events.map((e) => [e.t, e.model, e.tokens && totalOf(e.tokens)]),
    [
      [q1 + 300_000, 'opus', 1],
      [q1 + 4 * Q, 'opus', 2],
      [q1 + 5 * Q + 60_000, '', null],
    ]
  );
  for (const e of events) assert.deepEqual(Object.keys(e).sort(), ['agent', 'model', 'session', 't', 'tokens']);
  // outside the period, nothing
  assert.deepEqual(ledgerEvents(s, { start: YEAR.end, end: YEAR.end + 1 }), []);
});

test('merging: a session whose file is on disk stays the file’s, one whose file is gone is the ledger’s, never both', () => {
  const t = at('2026-03-01T10:00:00Z');
  const event = (session, total, agent = 'claude-code') => ({ agent, t, session, model: 'opus', tokens: tokens(total) });
  const files = [
    event('whole', 100),
    // its transcript is gone, its subagent's file is left
    event('part', 40),
    // its transcript carries a resumed copy of another session's message, which wrapped counted for that one
    event('copied', 100),
    event('g1', 10, 'gemini'),
    { agent: 'cursor', t, session: '', model: 'x', tokens: tokens(7) },
  ];
  const mark = (agent, session, total) => line({ agent, session, first: t, last: t, marks: [[t, 'opus', total, 0, 0, 0, 0]] });
  const ledger = parseLedger(
    [
      mark('claude-code', 'whole', 100),
      mark('claude-code', 'part', 90),
      mark('claude-code', 'copied', 500),
      mark('claude-code', 'gone', 30),
      mark('gemini', 'g1', 50),
      mark('codex', 'not-asked', 5),
    ].join('\n')
  );
  const present = new Map([['claude-code', new Set(['whole', 'copied'])]]);
  const { events, filled } = mergeLedger(files, ledger, new Set(['claude-code', 'gemini', 'cursor']), YEAR, present);
  const bySession = {};
  for (const e of events) bySession[`${e.agent}:${e.session}`] = (bySession[`${e.agent}:${e.session}`] ?? 0) + (e.tokens ? totalOf(e.tokens) : 0);
  assert.deepEqual(bySession, { 'claude-code:whole': 100, 'claude-code:part': 90, 'claude-code:copied': 100, 'claude-code:gone': 30, 'gemini:g1': 10, 'cursor:': 7 });
  assert.deepEqual([...filled], ['claude-code']);
  // a ledger that knows less than what is left of a session changes nothing
  const behind = parseLedger(mark('claude-code', 'part', 30));
  assert.deepEqual(mergeLedger(files, behind, new Set(['claude-code']), YEAR, present).events, files);
});

test('merging: a codex conversation the thread index alone still knows gives way to the ledger’s count, unless the index counted more', () => {
  const t = at('2026-03-01T10:00:00Z');
  const thread = (total) => ({ agent: 'codex', t, session: 'codex-thread-th1', model: 'gpt-5.5', tokens: tokens(total), estimated: true });
  const ledger = parseLedger(line({ agent: 'codex', session: 'th1', first: t, last: t, marks: [[t, 'gpt-5.5', 60, 30, 0, 10, 0]] }));
  const equal = mergeLedger([thread(100)], ledger, new Set(['codex']), YEAR).events;
  assert.deepEqual(
    equal.map((e) => [e.session, totalOf(e.tokens), e.tokens.output]),
    [['th1', 100, 30]]
  );
  const more = mergeLedger([thread(150)], ledger, new Set(['codex']), YEAR).events;
  assert.deepEqual(
    more.map((e) => [e.session, totalOf(e.tokens)]),
    [['codex-thread-th1', 150]]
  );
});

test('detection: each reader counts the sessions only the ledger has, once, beside its own files, the thread index and the prompt log', async () => {
  const env = { home: FIXTURE_HOME, platform: 'darwin', vars: {} };
  const t = (iso) => at(iso);
  const session = (agent, id, iso) => line({ agent, session: id, first: t(iso), last: t(iso) + 60_000, marks: [[t(iso), 'm', 1, 0, 0, 0, 0]] });
  const ledger = parseLedger(
    [
      // s-one still has its transcript; jan is gone
      session('claude-code', 's-one', '2026-03-01T10:00:00Z'),
      session('claude-code', 'jan', '2026-01-10T10:00:00Z'),
      // cx-1 still has its rollout
      session('codex', 'cx-1', '2026-03-01T12:00:00Z'),
      session('codex', 'cx-gone', '2026-02-01T10:00:00Z'),
      session('gemini', 'gm-old', '2026-01-20T10:00:00Z'),
      // last year: not in the period
      session('claude-code', 'old', '2025-06-01T10:00:00Z'),
    ].join('\n')
  );
  const plain = { claude: claude.detect(env, YEAR), codex: await codex.detect(env, YEAR), gemini: gemini.detect(env, YEAR) };
  const withLedger = {
    claude: claude.detect(env, YEAR, ledgerSessions(ledger, 'claude-code', YEAR)),
    codex: await codex.detect(env, YEAR, ledgerSessions(ledger, 'codex', YEAR)),
    gemini: gemini.detect(env, YEAR, ledgerSessions(ledger, 'gemini', YEAR)),
  };
  assert.equal(withLedger.claude.sessions, plain.claude.sessions + 1);
  assert.equal(withLedger.claude.since, t('2026-01-10T10:00:00Z'));
  assert.equal(withLedger.codex.sessions, plain.codex.sessions + 1);
  assert.equal(withLedger.codex.since, t('2026-02-01T10:00:00Z'));
  assert.equal(withLedger.gemini.sessions, plain.gemini.sessions + 1);
  assert.equal(withLedger.gemini.since, t('2026-01-20T10:00:00Z'));
  // an agent with no files left at all is still found, by the ledger alone
  const empty = { home: fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-ledger-empty-')), platform: 'darwin', vars: {} };
  try {
    const found = claude.detect(empty, YEAR, ledgerSessions(ledger, 'claude-code', YEAR));
    assert.deepEqual([found.installed, found.sessions, found.since], [true, 2, t('2026-01-10T10:00:00Z')]);
  } finally {
    fs.rmSync(empty.home, { recursive: true, force: true });
  }
});

/** A copy of wrapped's fixture home, `npx agentmash wrapped --yes --json` run in it. */
function wrapped(home) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1', AGENTMASH_HOME: home, AGENTMASH_TELEMETRY: '0' };
  for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'AGENTMASH_DISABLE']) delete env[k];
  const r = spawnSync(process.execPath, [BIN, 'wrapped', '--yes', '--json', '--since', '2026-01-01'], { env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return { data: JSON.parse(r.stdout), said: r.stderr };
}

test('wrapped counts a session whose transcript is gone from the ledger the hooks wrote, and one still on disk once', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-ledger-'));
  try {
    fs.cpSync(FIXTURE_HOME, home, { recursive: true });
    const before = wrapped(home).data;
    const tokensOf = (data, id) => data.agents.find((a) => a.id === id)?.tokens ?? 0;

    // the hooks' own writer, as stop.mjs runs it, over the sessions still on disk
    const projects = path.join(home, '.claude', 'projects', '-Users-me-app');
    const opts = { env: { AGENTMASH_HOME: home }, home, scratch: path.join(home, 'tmp') };
    for (const s of ['s-one', 's-two']) assert.ok(recordUsage({ session_id: s, transcript_path: path.join(projects, `${s}.jsonl`) }, opts));
    // and one from January whose transcript Claude Code has since deleted
    const jan = path.join(projects, 's-jan.jsonl');
    const usage = { input_tokens: 4, output_tokens: 400, cache_creation_input_tokens: 4000, cache_read_input_tokens: 40000 };
    const assistant = (id, ts) =>
      JSON.stringify({ type: 'assistant', sessionId: 's-jan', message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text: '<reply>' }], usage }, requestId: `r-${id}`, timestamp: ts });
    fs.writeFileSync(jan, `${assistant('m1', '2026-01-15T09:05:00.000Z')}\n${assistant('m2', '2026-01-15T09:50:00.000Z')}\n`);
    assert.ok(recordUsage({ session_id: 's-jan', transcript_path: jan }, opts));
    fs.rmSync(jan);
    assert.ok(fs.existsSync(ledgerFile({ home, vars: { AGENTMASH_HOME: home } })));

    const { data, said } = wrapped(home);
    // s-one and s-two once, s-jan from the ledger
    assert.equal(tokensOf(data, 'claude-code'), tokensOf(before, 'claude-code') + 2 * (4 + 400 + 4000 + 40000));
    assert.equal(data.agents.find((a) => a.id === 'claude-code').sessions, before.agents.find((a) => a.id === 'claude-code').sessions + 1);
    assert.equal(data.agents.find((a) => a.id === 'claude-code').firstDay, '2026-01-15');
    assert.equal(tokensOf(data, 'codex'), tokensOf(before, 'codex'));
    assert.match(data.agents.find((a) => a.id === 'claude-code').source, /\.agentmash\/usage\.jsonl$/);
    // the line before the questions goes back to January
    assert.match(said, /Claude Code\s+3 sessions since Jan(uary)? 15/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
