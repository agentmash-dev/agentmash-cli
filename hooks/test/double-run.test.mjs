// One run per hook and event (firstRun in lib.mjs). The hooks `npx agentmash
// login` wrote into Claude Code's settings and the ones the agentmash plugin
// carries are the same scripts, both run with --global, and Claude Code starts
// both for every event with the same input. What these tests pin: two copies
// of one event reach the room once, a repository's own install still reports
// exactly once beside them, two different events a moment apart both report,
// and the markers do not pile up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOUBLE_RUN_WINDOW_MS, RUN_MARKER_KEEP_MS, firstRun, pruneRunMarkers } from '../lib.mjs';
import { HOOKS_DIR, USER_TOKEN, eventsOf, machine, runHook, session, startServer, within } from './fixtures.mjs';
import { tempDir } from './tmp.mjs';

/**
 * A stand-in for the plugin's shim (cli/plugins/shim/run.mjs): run as
 * `node <plugin>/scripts/agentmash.mjs <script> --global`, it imports the hook
 * in the same process, so the command line names the shim first and the
 * script after it, as the plugin's hooks.json has it.
 */
function pluginShim() {
  const dir = tempDir('agentmash-plugin-');
  fs.mkdirSync(path.join(dir, 'scripts'));
  const shim = path.join(dir, 'scripts', 'agentmash.mjs');
  fs.writeFileSync(
    shim,
    `const script = process.argv[2];\nawait import(${JSON.stringify(pathToFileURL(HOOKS_DIR).href)} + '/' + script);\n`
  );
  return dir;
}

const edit = (project, sessionId, toolUseId) => ({
  session_id: sessionId,
  cwd: project,
  hook_event_name: 'PostToolUse',
  tool_name: 'Edit',
  tool_input: { file_path: path.join(project, 'src/models/user.ts'), old_string: 'id: string', new_string: 'id: string; name: string' },
  tool_response: { filePath: path.join(project, 'src/models/user.ts') },
  tool_use_id: toolUseId,
});

/** Edits the room was told about, once `count` have come or the wait is over, with a short wait for any straggler. */
async function editsOf(server, count) {
  await eventsOf(server, count);
  await new Promise((r) => setTimeout(r, within(400)));
  return server.requests.filter((r) => r.path === '/events' && r.body?.event_type === 'edit');
}

test("login's hooks and the plugin's, both installed, report one edit once", async () => {
  const server = await startServer();
  const m = machine(server.port);
  const plugin = pluginShim();
  try {
    const payload = edit(m.project, session(), 'toolu_once');
    // as Claude Code starts them: every matching hook at the same moment, the same input on each stdin
    const [settings, viaPlugin] = await Promise.all([
      runHook('post_tool_use.mjs', payload, m.env, ['--global']),
      runHook('scripts/agentmash.mjs', payload, m.env, ['post_tool_use.mjs', '--global'], { dir: plugin }),
    ]);
    assert.deepEqual([settings.code, viaPlugin.code], [0, 0]);
    assert.deepEqual([settings.stderr, viaPlugin.stderr], ['', '']);
    const edits = await editsOf(server, 1);
    assert.equal(edits.length, 1, 'one report for one edit');
    assert.equal(edits[0].user, USER_TOKEN);
  } finally {
    await server.close();
  }
});

test("a repository's own install beside the plugin's and login's hooks: the edit is reported exactly once, by the repository's", async () => {
  const server = await startServer();
  const m = machine(server.port, { committed: true });
  // signed in too, so the global copies step aside for the repository's install and not for a missing sign-in
  fs.mkdirSync(path.join(m.home, '.agentmash'), { recursive: true });
  fs.writeFileSync(path.join(m.home, '.agentmash', 'user.json'), JSON.stringify({ url: server.url, token: USER_TOKEN, login: 'bob' }));
  const plugin = pluginShim();
  try {
    const payload = edit(m.project, session(), 'toolu_repo');
    await Promise.all([
      runHook('post_tool_use.mjs', payload, { ...m.env, CLAUDE_PROJECT_DIR: m.project }),
      runHook('post_tool_use.mjs', payload, m.env, ['--global']),
      runHook('scripts/agentmash.mjs', payload, m.env, ['post_tool_use.mjs', '--global'], { dir: plugin }),
    ]);
    const edits = await editsOf(server, 1);
    assert.equal(edits.length, 1, 'one report for one edit');
    assert.equal(edits[0].room, 'mash_agentsroomagentsroomagen', "with the repository's own room key");
  } finally {
    await server.close();
  }
});

test('two edits a moment apart, each run twice, are each reported once', async () => {
  const server = await startServer();
  const m = machine(server.port);
  const plugin = pluginShim();
  try {
    const s = session();
    const twice = (payload) =>
      Promise.all([
        runHook('post_tool_use.mjs', payload, m.env, ['--global']),
        runHook('scripts/agentmash.mjs', payload, m.env, ['post_tool_use.mjs', '--global'], { dir: plugin }),
      ]);
    await Promise.all([twice(edit(m.project, s, 'toolu_first')), twice(edit(m.project, s, 'toolu_second'))]);
    const edits = await editsOf(server, 2);
    assert.equal(edits.length, 2, 'two edits, two reports');
  } finally {
    await server.close();
  }
});

test('the first copy of a global run goes ahead, a copy with the same input does not, and anything else does', () => {
  const dir = tempDir('agentmash-runs-');
  const global = ['node', '/home/me/.agentmash/hooks/pre_tool_use.mjs', '--global'];
  const plugin = ['node', '/plugins/agentmash/scripts/agentmash.mjs', 'pre_tool_use.mjs', '--global'];
  const now = Date.now();
  assert.equal(firstRun('{"tool_use_id":"a"}', { argv: global, now, dir }), true);
  assert.equal(firstRun('{"tool_use_id":"a"}', { argv: plugin, now: now + 300, dir }), false, "the plugin's copy of the same run");
  assert.equal(firstRun('{"tool_use_id":"b"}', { argv: plugin, now: now + 300, dir }), true, 'another call');
  assert.equal(
    firstRun('{"tool_use_id":"a"}', { argv: ['node', '/home/me/.agentmash/hooks/prompt_note.mjs', '--global'], now: now + 300, dir }),
    true,
    'another script on the same event'
  );
  assert.equal(firstRun('{"tool_use_id":"a"}', { argv: ['node', '/repo/.claude/agentmash/pre_tool_use.mjs'], now: now + 300, dir }), true, "a repository's own install never steps aside");
  assert.equal(firstRun('{"tool_use_id":"a"}', { argv: [...global, '--client', 'codex'], now: now + 300, dir }), true, "another agent's run is never Claude Code's copy");
  assert.equal(firstRun('{"tool_use_id":"a"}', { argv: [...global, '--detach'], now: now + 300, dir }), true, 'nor a run handing itself to the background');
  // the same input a turn later is a new event (a Stop's input is the same every turn)
  assert.equal(firstRun('{"tool_use_id":"a"}', { argv: global, now: now + DOUBLE_RUN_WINDOW_MS + 1, dir }), true);
  assert.equal(firstRun('{"tool_use_id":"a"}', { argv: plugin, now: now + DOUBLE_RUN_WINDOW_MS + 200, dir }), false, 'and its copy steps aside again');
});

test('the same input run again after the first run ended is a repeat, not a copy, and goes ahead', () => {
  const dir = tempDir('agentmash-runs-');
  const argv = ['node', '/home/me/.agentmash/hooks/user_prompt_submit.mjs', '--global'];
  const now = Date.now();
  assert.equal(firstRun('{"prompt":"continue"}', { argv, now, dir }), true);
  // a second identical prompt a moment later, or a test that runs the hook twice: the first process has exited
  assert.equal(firstRun('{"prompt":"continue"}', { argv, now: now + 400, dir, alive: () => false }), true);
  // and a copy of that one, while it runs, still steps aside
  assert.equal(firstRun('{"prompt":"continue"}', { argv, now: now + 450, dir, alive: () => true }), false);
});

test('a marker that cannot be made never stops a hook', () => {
  const file = path.join(tempDir('agentmash-runs-'), 'not-a-folder');
  fs.writeFileSync(file, '');
  assert.equal(firstRun('{}', { argv: ['node', 'x.mjs', '--global'], dir: file }), true);
  assert.equal(firstRun('{}', { argv: ['node', 'x.mjs', '--global'], dir: file }), true);
});

test('old markers are cleared, at most once in a while, and new ones stay', async () => {
  const server = await startServer();
  const m = machine(server.port);
  try {
    const dir = path.join(m.home, '.agentmash', 'runs');
    fs.mkdirSync(dir, { recursive: true });
    const old = (Date.now() - RUN_MARKER_KEEP_MS - 60_000) / 1000;
    for (const name of ['0123456789abcdef0123456789abcdef', 'fedcba9876543210fedcba9876543210']) {
      fs.writeFileSync(path.join(dir, name), '1');
      fs.utimesSync(path.join(dir, name), old, old);
    }
    fs.writeFileSync(path.join(dir, 'fresh0000000000000000000000000000'), String(Date.now()));
    await runHook('post_tool_use.mjs', edit(m.project, session(), 'toolu_prune'), m.env, ['--global']);
    const left = fs.readdirSync(dir).filter((n) => n !== '.pruned');
    assert.ok(!left.includes('0123456789abcdef0123456789abcdef') && !left.includes('fedcba9876543210fedcba9876543210'), 'the old markers are gone');
    assert.ok(left.includes('fresh0000000000000000000000000000'), 'a recent one stays');
    assert.equal(left.length, 2, "the recent one and this run's own");

    // pruned a moment ago: an old marker made now waits for the next round
    fs.writeFileSync(path.join(dir, 'later000000000000000000000000000'), '1');
    fs.utimesSync(path.join(dir, 'later000000000000000000000000000'), old, old);
    pruneRunMarkers(dir);
    assert.ok(fs.existsSync(path.join(dir, 'later000000000000000000000000000')));
    pruneRunMarkers(dir, Date.now() + RUN_MARKER_KEEP_MS + 1);
    assert.ok(!fs.existsSync(path.join(dir, 'later000000000000000000000000000')));
  } finally {
    await server.close();
  }
});
