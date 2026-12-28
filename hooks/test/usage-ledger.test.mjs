// The usage ledger (usage_ledger.mjs): what the stop and session_end hooks
// write to ~/.agentmash/usage.jsonl for each Claude Code, Codex and Gemini CLI
// session, from the session's own transcript. The counts are the ones
// `npx agentmash wrapped` reads from the same files (its readers are run on
// them here and compared), a line written twice changes nothing, no word of a
// prompt or reply and no path gets in, and a ledger that cannot be written
// costs the session nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordUsage, ledgerPath } from '../usage_ledger.mjs';
import * as claude from '../../cli/wrapped/sources/claude.mjs';
import * as codex from '../../cli/wrapped/sources/codex.mjs';
import * as gemini from '../../cli/wrapped/sources/gemini.mjs';
import { parseLedger, ledgerEvents } from '../../cli/wrapped/sources/ledger.mjs';
import { runHook, within } from './fixtures.mjs';
import { sessionEnd } from './fixtures/gemini/session.mjs';
import { tempDir } from './tmp.mjs';

const WRAPPED_HOME = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'cli', 'test', 'fixtures', 'wrapped', 'home');
const ALL = { start: 0, end: Date.UTC(2100, 0, 1) };
const PARTS = ['input', 'output', 'cacheWrite', 'cacheRead', 'reasoning'];
const zero = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 });
const add = (into, t) => {
  for (const p of PARTS) into[p] += t[p];
  return into;
};

/** A machine: a home with Claude Code's, Codex's and Gemini CLI's history copied from wrapped's fixtures, a project and a temp folder of its own. */
function machine() {
  const home = tempDir('ledger-home-');
  fs.cpSync(WRAPPED_HOME, home, { recursive: true });
  const project = tempDir('ledger-project-');
  const scratch = tempDir('ledger-tmp-');
  // nothing of the runner's own agents' folders, nor its own temp folder: this machine's
  const env = { HOME: home, USERPROFILE: home, AGENTMASH_HOME: home, AGENTMASH_DEV: 'bob', CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', XDG_CONFIG_HOME: '', TMPDIR: scratch, TMP: scratch, TEMP: scratch };
  return { home, project, scratch, env, ledger: path.join(home, '.agentmash', 'usage.jsonl') };
}

const claudeDir = (m) => path.join(m.home, '.claude', 'projects', '-Users-me-app');
const lines = (m) => (fs.existsSync(m.ledger) ? fs.readFileSync(m.ledger, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

/** A session's merged counts as wrapped reads them back from the ledger. */
function fromLedger(m, agent, session) {
  const s = parseLedger(fs.readFileSync(m.ledger, 'utf8')).get(`${agent}\u0000${session}`);
  assert.ok(s, `the ledger has ${agent} ${session}`);
  return ledgerEvents(s, ALL).reduce((sum, e) => (e.tokens ? add(sum, e.tokens) : sum), zero());
}

/** The same session as wrapped's own reader counts it from the agent's files. */
async function fromFiles(source, m, session) {
  const env = { home: m.home, platform: process.platform, vars: {} };
  const { events } = await source.read(env, ALL);
  return events.filter((e) => e.session === session).reduce((sum, e) => add(sum, e.tokens), zero());
}

const stopOf = (m, session, transcript) => ({ session_id: session, transcript_path: transcript, cwd: m.project, hook_event_name: 'Stop', stop_hook_active: false });

/** An assistant line of Claude Code's, carrying a reply and a tool call whose words must never reach the ledger. */
function assistantLine(session, id, timestamp, usage, model = 'claude-opus-5-5') {
  return JSON.stringify({
    parentUuid: null,
    isSidechain: false,
    cwd: '/Users/me/secret-project',
    sessionId: session,
    gitBranch: 'feat/secret-branch',
    type: 'assistant',
    message: {
      id,
      type: 'message',
      role: 'assistant',
      model,
      content: [
        { type: 'text', text: 'REPLY-WORDS-NEVER-KEPT' },
        { type: 'tool_use', id: `tu_${id}`, name: 'Edit', input: { file_path: '/Users/me/secret-project/src/private.ts', old_string: 'a', new_string: 'b' } },
      ],
      usage,
    },
    requestId: `req_${id}`,
    uuid: `u-${id}`,
    timestamp,
  });
}

const promptLine = (session, text, timestamp) =>
  JSON.stringify({ type: 'user', sessionId: session, cwd: '/Users/me/secret-project', message: { role: 'user', content: text }, uuid: `p-${timestamp}`, timestamp });

test('stop writes the session’s counts, its subagents’ with them, the same wrapped reads from its files', async () => {
  const m = machine();
  const transcript = path.join(claudeDir(m), 's-one.jsonl');
  const result = await runHook('stop.mjs', stopOf(m, 's-one', transcript), m.env);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '');
  assert.ok(result.elapsed < within(1500), `stop took ${result.elapsed}ms`);

  const [line, ...more] = lines(m);
  assert.equal(more.length, 0);
  assert.deepEqual(Object.keys(line), ['v', 'agent', 'session', 'day', 'first', 'last', 'model', 'tokens', 'marks']);
  assert.equal(line.agent, 'claude-code');
  assert.equal(line.session, 's-one');
  assert.equal(line.first, Date.parse('2026-03-01T10:00:00.000Z'));
  assert.equal(line.last, Date.parse('2026-03-01T11:30:00.000Z'));
  // the subagent's haiku call counts under its parent, as in wrapped
  assert.ok(line.marks.some((mark) => mark[1] === 'claude-haiku-5-5'));
  const files = await fromFiles(claude, m, 's-one');
  assert.deepEqual(line.tokens, files);
  assert.deepEqual(fromLedger(m, 'claude-code', 's-one'), files);
});

test('a line written again, or counted again from the start, changes nothing; a new turn adds only its quarter hour', async () => {
  const m = machine();
  const transcript = path.join(claudeDir(m), 's-one.jsonl');
  await runHook('stop.mjs', stopOf(m, 's-one', transcript), m.env);
  const before = fromLedger(m, 'claude-code', 's-one');

  // nothing new in the transcript: nothing written
  await runHook('stop.mjs', stopOf(m, 's-one', transcript), m.env);
  assert.equal(lines(m).length, 1);

  // the same lines twice over, and the whole session counted again with its scratch gone (a reboot, a resume)
  fs.appendFileSync(m.ledger, fs.readFileSync(m.ledger));
  await runHook('stop.mjs', stopOf(m, 's-one', transcript), { ...m.env, TMPDIR: tempDir('ledger-tmp-again-') });
  assert.equal(lines(m).length, 3);
  assert.deepEqual(fromLedger(m, 'claude-code', 's-one'), before);

  // a new turn: one line, with only the quarter hour it fell in
  const usage = { input_tokens: 7, output_tokens: 70, cache_creation_input_tokens: 700, cache_read_input_tokens: 7000 };
  fs.appendFileSync(transcript, `${assistantLine('s-one', 'msg_new', '2026-03-01T12:40:00.000Z', usage)}\n`);
  await runHook('stop.mjs', stopOf(m, 's-one', transcript), m.env);
  const last = lines(m).at(-1);
  assert.deepEqual(last.marks, [[Date.parse('2026-03-01T12:30:00.000Z'), 'claude-opus-5-5', 7, 70, 700, 7000, 0]]);
  assert.equal(last.last, Date.parse('2026-03-01T12:40:00.000Z'));
  assert.deepEqual(fromLedger(m, 'claude-code', 's-one'), add({ ...before }, { input: 7, output: 70, cacheWrite: 700, cacheRead: 7000, reasoning: 0 }));
  assert.deepEqual(fromLedger(m, 'claude-code', 's-one'), await fromFiles(claude, m, 's-one'));
});

test('no word of a prompt or reply, no path, branch or file name reaches the ledger', async () => {
  const m = machine();
  const dir = claudeDir(m);
  const transcript = path.join(dir, 's-words.jsonl');
  const usage = { input_tokens: 3, output_tokens: 30, cache_creation_input_tokens: 300, cache_read_input_tokens: 3000 };
  fs.writeFileSync(
    transcript,
    [
      promptLine('s-words', 'PROMPT-WORDS-NEVER-KEPT, read /Users/me/secret-project/.env', '2026-04-02T09:00:00.000Z'),
      assistantLine('s-words', 'msg_w1', '2026-04-02T09:00:05.000Z', usage),
      promptLine('s-words', 'MORE-PROMPT-WORDS', '2026-04-02T09:20:00.000Z'),
      assistantLine('s-words', 'msg_w2', '2026-04-02T09:20:05.000Z', usage, 'claude-sonnet-5-5'),
      '',
    ].join('\n')
  );
  await runHook('stop.mjs', stopOf(m, 's-words', transcript), m.env);
  await runHook('session_end.mjs', { session_id: 's-words', transcript_path: transcript, cwd: m.project, hook_event_name: 'SessionEnd', reason: 'exit' }, m.env);

  const text = fs.readFileSync(m.ledger, 'utf8');
  for (const secret of ['PROMPT-WORDS', 'REPLY-WORDS', 'secret', 'private.ts', '.env', '/Users', 'feat/', 'msg_w', 'req_', 'Edit', m.home]) {
    assert.ok(!text.includes(secret), `the ledger holds no ${secret}`);
  }
  // every string in it is the agent, the session, the day or a model's name
  const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
  const allowed = new Set(['claude-code', 's-words', '2026-04-02', 'claude-opus-5-5', 'claude-sonnet-5-5']);
  for (const line of lines(m)) {
    // the day is the machine's local date of the first event
    allowed.add(line.day);
    for (const s of strings(line)) assert.ok(allowed.has(s), `unexpected string in the ledger: ${s}`);
  }
});

test('a resumed session’s copies of another session’s lines count for that session alone', async () => {
  const m = machine();
  const transcript = path.join(claudeDir(m), 's-fork.jsonl');
  const usage = { input_tokens: 1, output_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 };
  const copied = fs.readFileSync(path.join(claudeDir(m), 's-one.jsonl'), 'utf8');
  fs.writeFileSync(transcript, `${copied}${assistantLine('s-fork', 'msg_f1', '2026-03-02T09:00:00.000Z', usage)}\n`);
  await runHook('stop.mjs', stopOf(m, 's-fork', transcript), m.env);
  const [line] = lines(m);
  assert.equal(line.session, 's-fork');
  assert.deepEqual(line.tokens, { input: 1, output: 10, cacheWrite: 100, cacheRead: 1000, reasoning: 0 });
  assert.equal(parseLedger(fs.readFileSync(m.ledger, 'utf8')).size, 1, 's-one is not written by s-fork’s hooks');
});

test('a ledger that cannot be written costs the session nothing, and the next turn that can write it says the whole session', async () => {
  const m = machine();
  const transcript = path.join(claudeDir(m), 's-one.jsonl');
  // ~/.agentmash is a file: no folder, no ledger
  fs.writeFileSync(path.join(m.home, '.agentmash'), 'not a folder');
  // stop last: what it read without writing must not be kept as read (session_end clears it either way)
  for (const [script, event] of [
    ['session_end.mjs', 'SessionEnd'],
    ['stop.mjs', 'Stop'],
  ]) {
    const result = await runHook(script, { ...stopOf(m, 's-one', transcript), hook_event_name: event }, m.env);
    assert.equal(result.code, 0, script);
    assert.equal(result.stdout, '', script);
    assert.equal(result.stderr, '', script);
    assert.ok(result.elapsed < within(1500), `${script} took ${result.elapsed}ms`);
  }
  fs.rmSync(path.join(m.home, '.agentmash'));
  await runHook('stop.mjs', stopOf(m, 's-one', transcript), m.env);
  assert.deepEqual(fromLedger(m, 'claude-code', 's-one'), await fromFiles(claude, m, 's-one'));
});

test('nothing is read or written for a transcript outside the agent’s folder, another agent’s hooks, or with the ledger or AgentMash off, in the environment or a .env', async () => {
  const m = machine();
  const elsewhere = path.join(tempDir('ledger-elsewhere-'), 's-one.jsonl');
  fs.copyFileSync(path.join(claudeDir(m), 's-one.jsonl'), elsewhere);
  const inPlace = path.join(claudeDir(m), 's-one.jsonl');
  for (const [payload, env, args] of [
    [stopOf(m, 's-one', elsewhere), m.env, []],
    [stopOf(m, 's-one', 'relative/s-one.jsonl'), m.env, []],
    [stopOf(m, '../../escape', inPlace), m.env, []],
    [stopOf(m, 's-one', inPlace), m.env, ['--global', '--client', 'copilot']],
    [stopOf(m, 's-one', inPlace), { ...m.env, AGENTMASH_USAGE_LEDGER: '0' }, []],
    [stopOf(m, 's-one', inPlace), { ...m.env, AGENTMASH_DISABLE: '1' }, []],
  ]) {
    const result = await runHook('stop.mjs', payload, env, args);
    assert.equal(result.code, 0);
  }
  // the switches in the project's .env files, as every other setting is read
  fs.writeFileSync(path.join(m.project, '.env'), 'AGENTMASH_DISABLE=1 # off here\n');
  await runHook('stop.mjs', stopOf(m, 's-one', inPlace), m.env);
  fs.rmSync(path.join(m.project, '.env'));
  fs.mkdirSync(path.join(m.project, '.claude', 'agentmash'), { recursive: true });
  fs.writeFileSync(path.join(m.project, '.claude', 'agentmash', '.env'), 'AGENTMASH_USAGE_LEDGER="off"\n');
  await runHook('stop.mjs', stopOf(m, 's-one', inPlace), m.env);
  assert.ok(!fs.existsSync(m.ledger), 'no ledger');
  // and the environment's word wins over theirs
  await runHook('stop.mjs', stopOf(m, 's-one', inPlace), { ...m.env, AGENTMASH_USAGE_LEDGER: 'on' });
  assert.equal(lines(m).length, 1);
});

test('a long history is read a budget at a time, and a line longer than the whole budget is passed over', () => {
  const m = machine();
  const dir = claudeDir(m);
  const transcript = path.join(dir, 's-long.jsonl');
  const usage = { input_tokens: 2, output_tokens: 20, cache_creation_input_tokens: 200, cache_read_input_tokens: 2000 };
  const turns = [];
  for (let i = 0; i < 12; i++) {
    const at = new Date(Date.UTC(2026, 4, 1, 9, i * 10)).toISOString();
    turns.push(promptLine('s-long', `${'x'.repeat(i === 5 ? 6000 : 10)}`, at), assistantLine('s-long', `msg_l${i}`, at, usage));
  }
  fs.writeFileSync(transcript, `${turns.join('\n')}\n`);
  const opts = { env: { AGENTMASH_HOME: m.home }, home: m.home, scratch: m.scratch, budget: 2500 };
  // a call that only passed over part of the long line writes nothing, and the next goes on from there
  let wrote = 0;
  for (let i = 0; i < 40; i++) if (recordUsage({ session_id: 's-long', transcript_path: transcript }, opts)) wrote++;
  assert.ok(wrote > 3, `written over ${wrote} calls`);
  // the 6000-character prompt was passed over, and every turn still counted once
  assert.deepEqual(fromLedger(m, 'claude-code', 's-long'), { input: 24, output: 240, cacheWrite: 2400, cacheRead: 24000, reasoning: 0 });
  assert.equal(recordUsage({ session_id: 's-long', transcript_path: transcript }, opts), null, 'nothing new, nothing written');
});

test('codex: stop writes the rollout’s counts under its session_meta id, as wrapped counts them', async () => {
  const m = machine();
  const rollout = path.join(m.home, '.codex', 'sessions', '2026', '03', '01', 'rollout-2026-03-01T12-00-00-cx-1.jsonl');
  const payload = { session_id: 'cx-1', transcript_path: rollout, cwd: m.project, hook_event_name: 'Stop', model: 'gpt-5.5', turn_id: 't1', stop_hook_active: false };
  const result = await runHook('stop.mjs', payload, m.env, ['--global', '--client', 'codex']);
  assert.equal(result.code, 0);
  const [line] = lines(m);
  assert.equal(line.agent, 'codex');
  assert.equal(line.session, 'cx-1');
  assert.equal(line.model, 'gpt-5.5');
  assert.deepEqual(line.tokens, await fromFiles(codex, m, 'cx-1'));
  // session_end, run as Codex runs it (in the background), finds nothing new
  await runHook('session_end.mjs', { session_id: 'cx-1', transcript_path: rollout, cwd: m.project, hook_event_name: 'SessionEnd', reason: 'exit' }, m.env, ['--global', '--client', 'codex']);
  assert.equal(lines(m).length, 1);
});

test('gemini cli: the generic hook hands session_end the chat, and the ledger gets its counts', async () => {
  const m = machine();
  const chat = path.join(m.home, '.gemini', 'tmp', 'app', 'chats', 'session-2026-03-01T13-00-gm1.jsonl');
  const payload = { ...sessionEnd(m.project, 'gm-1'), transcript_path: chat };
  const result = await runHook('agent_hook.mjs', payload, m.env, ['session_end', '--client', 'gemini']);
  assert.equal(result.code, 0);
  // session_end runs in the background, handed the payload: wait for its line
  const until = Date.now() + within(8000);
  while (!fs.existsSync(m.ledger) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  const [line] = lines(m);
  assert.equal(line?.agent, 'gemini');
  assert.equal(line.session, 'gm-1');
  assert.deepEqual(line.tokens, await fromFiles(gemini, m, 'gm-1'));
});

test('the ledger lives under AGENTMASH_HOME, beside the sign-in', () => {
  assert.equal(ledgerPath({ AGENTMASH_HOME: '/x' }), path.join('/x', '.agentmash', 'usage.jsonl'));
});
