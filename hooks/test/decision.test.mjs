// The decision pre_tool_use.mjs leaves for the agentmash mod (recordDecision
// in lib.mjs): what the room warned about for one call, by the call's id, for
// the mod to hold the edit with buttons at Claude Code's tool.check. What these
// tests pin: the level and the other side are the hook's own, no words of a
// request are kept, a quiet edit leaves nothing, and old decisions go.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DECISION_KEEP_MS, recordDecision } from '../lib.mjs';
import { HOLDER, machine, runHook, session, startServer } from './fixtures.mjs';
import { tempDir } from './tmp.mjs';

const editOf = (project, toolUseId, file = 'src/models/user.ts') => ({
  session_id: session(),
  cwd: project,
  hook_event_name: 'PreToolUse',
  tool_name: 'Edit',
  tool_input: { file_path: path.join(project, file), old_string: 'id: string', new_string: 'id: string; name: string' },
  tool_use_id: toolUseId,
});

const decisionOf = (home, id) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, '.agentmash', 'decisions', `${id}.json`), 'utf8'));
  } catch {
    return null;
  }
};

test("a warned edit leaves the hook's decision for the mod, by the call's id, with no words of anyone's request", async () => {
  const claim = { developer: 'alice', file_path: 'src/models/user.ts', paths: ['src/models'], task: 'soft deletes', created_ts: Date.now() - 60_000, expires_ts: Date.now() + 3_600_000 };
  const server = await startServer({ claims: [claim] });
  const m = machine(server.port);
  try {
    const out = await runHook('pre_tool_use.mjs', editOf(m.project, 'toolu_warned1'), m.env, ['--global']);
    assert.equal(out.code, 0);
    assert.match(JSON.parse(out.stdout).hookSpecificOutput.additionalContext, /alice/, 'the text warning is said as before');
    const decision = decisionOf(m.home, 'toolu_warned1');
    assert.ok(decision, 'a decision for the call');
    assert.equal(decision.v, 1);
    assert.equal(decision.path, 'src/models/user.ts');
    assert.ok(['active', 'parallel', 'recent', 'stale', 'nearby'].includes(decision.level), decision.level);
    assert.equal(decision.login, 'alice');
    assert.equal(decision.claimed, true);
    assert.equal(decision.claimed_by, 'alice');
    assert.equal(decision.claimed_until, claim.expires_ts);
    const kept = JSON.stringify(decision);
    assert.doesNotMatch(kept, new RegExp(HOLDER.task_hint), 'no task of theirs');
    assert.doesNotMatch(kept, /soft deletes/, 'no claim task');
    assert.deepEqual(Object.keys(decision).sort(), ['at', 'claimed', 'claimed_by', 'claimed_until', 'level', 'login', 'path', 'session_id', 'tool', 'tool_use_id', 'v']);
  } finally {
    await server.close();
  }
});

test('an edit nobody else is on leaves no decision', async () => {
  const server = await startServer({ holders: [] });
  const m = machine(server.port);
  try {
    await runHook('pre_tool_use.mjs', editOf(m.project, 'toolu_quiet1'), m.env, ['--global']);
    assert.equal(decisionOf(m.home, 'toolu_quiet1'), null);
  } finally {
    await server.close();
  }
});

test('decisions older than ten minutes are removed when a new one is written, and an id that is no file name writes nothing', () => {
  const dir = tempDir('agentmash-decisions-');
  const old = (Date.now() - DECISION_KEEP_MS - 60_000) / 1000;
  fs.writeFileSync(path.join(dir, 'toolu_old.json'), '{}');
  fs.utimesSync(path.join(dir, 'toolu_old.json'), old, old);
  const advised = [{ file: 'src/a.ts', advice: { level: 'active', developer: 'alim' } }];
  const answers = [['src/a.ts', { holders: [{ developer: 'alim', tool: 'codex' }], claims: [] }]];
  const made = recordDecision({ toolUseId: 'toolu_new', sessionId: 's1', advised, answers, dir });
  assert.equal(made.level, 'active');
  assert.equal(made.tool, 'codex');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['toolu_new.json']);
  assert.equal(recordDecision({ toolUseId: '../../etc/x', sessionId: 's1', advised, answers, dir }), null);
  assert.equal(recordDecision({ toolUseId: 'toolu_none', sessionId: 's1', advised: [], answers, dir }), null);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['toolu_new.json']);
});
