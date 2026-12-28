// The warning report: what the pre-edit hook tells the room of a warning it showed its agent, so impact can count
// what the agent did next. What these pin: it goes only to a server whose /check said it takes them (warnings: true,
// only where AGENTMASH_IMPACT counts), so a server that counts nothing, or one from before, is sent nothing new; it
// carries the file, the level, strict mode, the session and the time, never the advice's words or a prompt; a claim
// note goes as level claimed; and the edit is never held up for it: it is written to the outbox, never sent from the
// pre-edit hook, and the next hook whose own report reaches the room sends it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HOLDER, machine, runHook, session, startServer, within } from './fixtures.mjs';

const FILE = 'src/models/user.ts';

const editPayload = (project, sessionId) => ({
  session_id: sessionId,
  cwd: project,
  hook_event_name: 'PreToolUse',
  tool_name: 'Edit',
  tool_input: { file_path: path.join(project, 'src', 'models', 'user.ts'), old_string: 'id', new_string: 'uid' },
});

/** Every warning report the hook made: the ones that reached the room, and the ones it kept in the outbox as it went. */
function warningReports(server, home) {
  const sent = server.requests.filter((r) => r.path === '/events' && r.body?.event_type === 'warning').map((r) => r.body);
  const outbox = path.join(home, '.agentmash', 'outbox');
  const kept = fs.existsSync(outbox)
    ? fs.readdirSync(outbox).flatMap((name) => {
        try {
          const entry = JSON.parse(fs.readFileSync(path.join(outbox, name), 'utf8'));
          return entry?.body?.event_type === 'warning' ? [entry.body] : [];
        } catch {
          return [];
        }
      })
    : [];
  return [...sent, ...kept];
}

const settle = () => new Promise((r) => setTimeout(r, 300));

test('a server that does not say it takes warnings is sent none, however loud the warning', async () => {
  const server = await startServer({ holders: [HOLDER] });
  const { env, project, home } = machine(server.port, { committed: true });
  try {
    const res = await runHook('pre_tool_use.mjs', editPayload(project, session()), env);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /AgentMash/, 'the agent was warned');
    await settle();
    assert.deepEqual(warningReports(server, home), []);
    assert.ok(server.requests.every((r) => r.body?.event_type !== 'warning'));
  } finally {
    await server.close();
  }
});

test('a server that takes them is told the file, the level, strict mode, the session and the time, and never the words', async () => {
  const server = await startServer({ holders: [HOLDER], warnings: true });
  const { env, project, home } = machine(server.port, { committed: true });
  try {
    const id = session();
    const res = await runHook('pre_tool_use.mjs', editPayload(project, id), env);
    assert.equal(res.code, 0, res.stderr);
    await settle();
    const reports = warningReports(server, home);
    assert.equal(reports.length, 1, JSON.stringify(reports));
    const [r] = reports;
    assert.equal(r.session_id, id);
    assert.equal(r.file_path, FILE);
    assert.ok(['active', 'stale', 'parallel', 'recent', 'nearby'].includes(r.warning_level), r.warning_level);
    assert.equal(r.strict, false);
    assert.equal(r.acknowledged, false);
    assert.ok(Number.isFinite(Date.parse(r.timestamp)));
    for (const field of ['task_hint', 'text', 'advice', 'change_summary', 'prompt_id']) assert.ok(!(field in r), `no ${field}`);
    assert.doesNotMatch(JSON.stringify(r), /soft deletes|AgentMash:/, 'never the advice’s words or the teammate’s task');
  } finally {
    await server.close();
  }
});

test('a claim note goes as level claimed', async () => {
  const claim = { developer: 'alice', task: 'move users to postgres', paths: [FILE], file_path: FILE, minutes_left: 90, id: 'cl_1' };
  const server = await startServer({ holders: [], claims: [claim], warnings: true });
  const { env, project, home } = machine(server.port, { committed: true });
  try {
    const res = await runHook('pre_tool_use.mjs', editPayload(project, session()), env);
    assert.equal(res.code, 0, res.stderr);
    await settle();
    const reports = warningReports(server, home);
    assert.deepEqual(reports.map((r) => r.warning_level), ['claimed']);
  } finally {
    await server.close();
  }
});

test('the edit never waits on the report: with a room that never answers it, the hook is done as soon as one that warned nobody, and the next hook sends it', async () => {
  const server = await startServer({ holders: [HOLDER], warnings: true, hangEvents: true });
  const { env, project, home } = machine(server.port, { committed: true });
  fs.writeFileSync(path.join(project, 'src', 'models', 'team.ts'), 'export interface Team { id: string }\n');
  const quietEdit = (sessionId) => ({
    ...editPayload(project, sessionId),
    tool_input: { file_path: path.join(project, 'src', 'models', 'team.ts'), old_string: 'id', new_string: 'tid' },
  });
  try {
    const id = session();
    // the same kind of edit, of a file nobody else is in: no warning, so nothing to report
    const quiet = await runHook('pre_tool_use.mjs', quietEdit(id), env);
    assert.equal(quiet.code, 0, quiet.stderr);
    assert.deepEqual(warningReports(server, home), []);
    // a warned edit, with a room that would hold a report forever
    const warned = await runHook('pre_tool_use.mjs', editPayload(project, id), env);
    assert.equal(warned.code, 0, warned.stderr);
    assert.match(warned.stdout, /AgentMash/, 'the agent was warned');
    assert.ok(warned.elapsed < quiet.elapsed + within(400), `the warned edit took ${warned.elapsed} ms, the quiet one ${quiet.elapsed} ms`);
    assert.deepEqual(server.requests.filter((r) => r.path === '/events'), [], 'nothing was sent from the pre-edit hook');
    const [kept, ...more] = warningReports(server, home);
    assert.equal(more.length, 0);
    assert.equal(kept.file_path, FILE, 'it waits in the outbox');

    // the room answers again: the edit's own report arrives, and its hook sends the warning it found waiting
    server.answerEvents();
    const post = await runHook('post_tool_use.mjs', { ...editPayload(project, id), hook_event_name: 'PostToolUse' }, env);
    assert.equal(post.code, 0, post.stderr);
    const deadline = Date.now() + within(4000);
    let sent = [];
    while (Date.now() < deadline) {
      sent = server.requests.filter((r) => r.path === '/events' && r.body?.event_type === 'warning').map((r) => r.body);
      if (sent.length > 0) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(sent.length, 1, 'the next hook sent it');
    assert.equal(sent[0].report_id, kept.report_id, 'the report the pre-edit hook made, once');
    assert.equal(sent[0].session_id, id);
    assert.ok(Number.isFinite(sent[0].delayed_ms) && sent[0].delayed_ms >= 0, 'saying how long it waited, so the room dates it when it was shown');
    assert.ok(server.requests.findIndex((r) => r.body?.event_type === 'edit') < server.requests.findIndex((r) => r.body?.event_type === 'warning'), 'after the edit’s own report');
    assert.equal(warningReports(server, home).length, 1, 'and it left the outbox: the one report is the one sent');
  } finally {
    await server.close();
  }
});
