// Cursor, as `npx agentmash login` connects it now: the agentmash plugin,
// copied from cli/plugins/cursor/agentmash into ~/.cursor/plugins/local, with
// the entries an earlier login wrote straight into ~/.cursor/hooks.json and
// ~/.cursor/mcp.json taken out (each file kept first), and one copy only when
// the Cursor Marketplace's is installed. Every test runs in a home of its own
// (fixtures/machine.mjs): nothing here reads or writes the real ~/.cursor.
// Cursor itself is not run; the package's hooks are run the way Cursor runs a
// plugin's, through a shell in the plugin's folder
// (https://docs.grok.com/build/agents-window/hooks).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CLI_DIR, THEIRS, baseEnv, json, machine, run, runsOurs, shownHere, startServer } from './fixtures/machine.mjs';
import { tempDir } from './fixtures/tmp.mjs';
import { filesIn, sameTree } from '../agents/_plugin.mjs';
import { MODEL_INVOCABLE } from '../plugins/source/plugin.mjs';

const PACKAGE = path.join(CLI_DIR, 'plugins', 'cursor', 'agentmash');
const POSIX = process.platform !== 'win32';

const local = (m) => path.join(m.home, '.cursor', 'plugins', 'local', 'agentmash');
const hooksFile = (m) => path.join(m.home, '.cursor', 'hooks.json');
const mcpFile = (m) => path.join(m.home, '.cursor', 'mcp.json');
const login = (server, m, env = {}) => run(['login', '--server', server.url, '--no-open'], { ...m.env, ...env });
/** A CLI with no plugin for any harness: how every login before the plugin connected Cursor. */
const noPlugins = () => ({ AGENTMASH_PLUGINS_DIR: tempDir('agentmash-no-plugins-') });
const cursorOnly = () => machine({ with: [], codex: false, cursor: true, copilot: false });

/** Run a hook command as Cursor runs a plugin's: a shell, in the plugin's folder, the payload on stdin. */
function asCursor(command, payload, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(POSIX ? 'sh' : 'cmd', POSIX ? ['-c', command] : ['/c', command], { cwd, env: { ...baseEnv, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

test('the package is a Cursor plugin: its manifest, a skill per command, one rule, the hooks login always wrote, and the MCP server', () => {
  const manifest = json(path.join(PACKAGE, '.cursor-plugin', 'plugin.json'));
  assert.equal(manifest.name, 'agentmash');
  assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'kebab-case, as the Marketplace asks');
  assert.equal(manifest.version, json(path.join(CLI_DIR, 'package.json')).version);
  assert.deepEqual(Object.keys(manifest.author), ['name'], "Cursor's author is a name and an email");
  assert.ok(fs.existsSync(path.join(PACKAGE, manifest.logo)), 'the logo is in the package, at a relative path');
  assert.ok(fs.existsSync(path.join(PACKAGE, 'README.md')));

  // the Marketplace checklist: no path in a manifest leaves the package, and none is absolute
  for (const file of filesIn(PACKAGE)) {
    const text = fs.readFileSync(path.join(PACKAGE, file), 'utf8');
    if (file.endsWith('.json')) assert.doesNotMatch(text, /\.\.\/|"\/|[A-Z]:\\\\/, file);
    assert.doesNotMatch(text, /\/Users\/|\/home\//, file);
    assert.doesNotMatch(text, /\{\{[A-Za-z]/, `${file} has every placeholder filled`);
  }

  const skills = fs.readdirSync(path.join(PACKAGE, 'skills')).sort();
  assert.ok(skills.length >= 12, skills.join(', '));
  for (const name of skills) {
    const text = fs.readFileSync(path.join(PACKAGE, 'skills', name, 'SKILL.md'), 'utf8');
    const userOnly = /^disable-model-invocation: true$/m.test(text);
    assert.equal(userOnly, !MODEL_INVOCABLE.has(name), `${name}: only mash, who, claim and release reach the model's list`);
    assert.doesNotMatch(text, /\$[a-z-]+\b(?!ARGUMENTS)/, `${name} names commands as Cursor types them`);
  }
  assert.match(fs.readFileSync(path.join(PACKAGE, 'skills', 'mash-help', 'SKILL.md'), 'utf8'), /In Cursor the commands are skills/);

  const rule = fs.readFileSync(path.join(PACKAGE, 'rules', 'agentmash.mdc'), 'utf8');
  assert.match(rule, /^---\ndescription: .+\nalwaysApply: true\n---\n/);
  assert.ok(rule.split('\n').length < 15, 'one short rule');

  const hooks = json(path.join(PACKAGE, 'hooks', 'hooks.json'));
  assert.equal(hooks.version, 1, 'Cursor requires it');
  assert.deepEqual(Object.keys(hooks.hooks), ['preToolUse', 'afterFileEdit', 'beforeSubmitPrompt', 'sessionEnd']);
  assert.equal(hooks.hooks.preToolUse[0].matcher, 'Write', 'Cursor has no before-edit event: preToolUse on Write is the check');
  for (const [event, [entry]] of Object.entries(hooks.hooks)) {
    assert.match(entry.command, /^node \.\/scripts\/agentmash\.mjs cursor_hook\.mjs --global/, event);
    assert.ok(!runsOurs(entry.command), 'no path of this machine in a package everyone installs');
  }
  assert.match(hooks.hooks.preToolUse[0].command, /--neutral cursor-permission$/);

  const mcp = json(path.join(PACKAGE, 'mcp.json'));
  assert.deepEqual(mcp.mcpServers.agentmash, { command: 'node', args: ['${CURSOR_PLUGIN_ROOT}/scripts/agentmash.mjs', 'mcp_server.mjs'] });
  const launcher = fs.readFileSync(path.join(PACKAGE, 'scripts', 'agentmash.mjs'), 'utf8');
  assert.match(launcher, new RegExp(`const VERSION = '${manifest.version.replaceAll('.', '\\.')}';`));
  assert.match(launcher, /^const SURFACE = 'plugin:cursor';$/m, 'its hooks report as the Cursor plugin');
});

test("login moves Cursor from its own files into the plugin, taking out exactly what an earlier login wrote and keeping each file first", async () => {
  const server = await startServer();
  const m = cursorOnly();
  try {
    // an earlier login, before the plugin: straight into hooks.json and mcp.json, beside the person's own
    const before = await login(server, m, noPlugins());
    assert.equal(before.code, 0, before.stderr);
    assert.ok(runsOurs(json(hooksFile(m))), 'the direct form, to begin with');
    const direct = { hooks: fs.readFileSync(hooksFile(m), 'utf8'), mcp: fs.readFileSync(mcpFile(m), 'utf8') };

    const out = await login(server, m);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, shownHere(/Cursor\s+connected\s+~\/\.cursor\/plugins\/local\/agentmash/));
    assert.match(out.stdout, /restart Cursor, or run Developer: Reload Window/);
    assert.ok(sameTree(PACKAGE, local(m)), 'the package, whole, where Cursor loads local plugins');
    assert.deepEqual(json(hooksFile(m)), THEIRS.cursorHooks, 'their hooks, and none of ours: each hook runs once');
    assert.deepEqual(json(mcpFile(m)), THEIRS.cursorMcp);
    assert.equal(fs.readFileSync(`${hooksFile(m)}.before-agentmash-plugin`, 'utf8'), direct.hooks, 'kept as it was before the move');
    assert.equal(fs.readFileSync(`${mcpFile(m)}.before-agentmash-plugin`, 'utf8'), direct.mcp);
    assert.ok(fs.existsSync(path.join(m.hookDir, 'cursor_hook.mjs')), 'the scripts the plugin runs are where it looks');

    const again = await login(server, m);
    assert.match(again.stdout, /Cursor\s+already connected/);
    assert.doesNotMatch(again.stdout, /Reload Window/);
  } finally {
    await server.close();
  }
});

test('a plugin from an older login is replaced whole, a file the new one dropped included', async () => {
  const server = await startServer();
  const m = cursorOnly();
  try {
    await login(server, m);
    fs.writeFileSync(path.join(local(m), 'skills', 'old-command.md'), 'gone in this version\n');
    fs.writeFileSync(path.join(local(m), 'README.md'), 'an older README\n');
    const out = await login(server, m);
    assert.match(out.stdout, /Cursor\s+connected/);
    assert.ok(sameTree(PACKAGE, local(m)));
    assert.deepEqual(fs.readdirSync(path.dirname(local(m))), ['agentmash'], 'no folder of the swap left behind');
  } finally {
    await server.close();
  }
});

test("with the Marketplace's agentmash installed, login adds no copy of its own and takes out any it made", async () => {
  const server = await startServer();
  const m = cursorOnly();
  try {
    await login(server, m);
    const market = path.join(m.home, '.cursor', 'plugins', 'marketplaces', 'cursor-public', 'agentmash');
    fs.cpSync(PACKAGE, market, { recursive: true });
    const out = await login(server, m);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, /the agentmash plugin from the Cursor Marketplace is installed .* login keeps that one and adds no copy of its own/);
    assert.ok(!fs.existsSync(local(m)), 'Cursor would load both');
    const doctor = await run(['doctor'], m.env, m.home);
    assert.match(doctor.stdout, shownHere(/Cursor: hooks in the agentmash plugin, ~\/\.cursor\/plugins\/marketplaces\/cursor-public\/agentmash \(4 events\) · MCP server registered/));
    assert.match(doctor.stdout, /installed from the Cursor Marketplace, which logout leaves to you/);
  } finally {
    await server.close();
  }
});

test("a folder of somebody else's called agentmash among Cursor's local plugins is left as it is", async () => {
  const server = await startServer();
  const m = cursorOnly();
  try {
    fs.mkdirSync(path.join(local(m), '.cursor-plugin'), { recursive: true });
    fs.writeFileSync(path.join(local(m), '.cursor-plugin', 'plugin.json'), '{ "name": "agentmash-fork" }\n');
    const out = await login(server, m);
    assert.match(out.stdout, shownHere(/Cursor\s+skipped — ~\/\.cursor\/plugins\/local\/agentmash is a plugin of somebody else's: left as it is/));
    assert.equal(json(path.join(local(m), '.cursor-plugin', 'plugin.json')).name, 'agentmash-fork');
    await run(['logout'], m.env);
    assert.ok(fs.existsSync(path.join(local(m), '.cursor-plugin', 'plugin.json')), 'and logout leaves it too');
  } finally {
    await server.close();
  }
});

test('doctor names the plugin, and says when its scripts are gone or an earlier login is still in Cursor\'s files', async () => {
  const server = await startServer();
  const m = cursorOnly();
  try {
    await login(server, m);
    const ok = await run(['doctor'], m.env, m.home);
    assert.match(ok.stdout, shownHere(/Cursor: hooks in the agentmash plugin, ~\/\.cursor\/plugins\/local\/agentmash \(4 events\) · MCP server registered/));
    const tools = await run(['tools'], m.env, m.home);
    assert.match(tools.stdout, /cursor\s+Cursor\s+found\s+connected · plugin/);

    // an earlier login's entries back in hooks.json beside the plugin
    await login(server, m, noPlugins());
    const twice = await run(['doctor'], m.env, m.home);
    assert.match(twice.stdout, /as well as in the plugin, so each hook runs twice — run: npx agentmash login, which keeps the plugin/);

    await login(server, m);
    fs.rmSync(path.join(m.hookDir, 'cursor_hook.mjs'));
    const gone = await run(['doctor'], m.env, m.home);
    assert.match(gone.stdout, /the plugin runs .*cursor_hook\.mjs, not on this machine, so it checks nothing before an edit — run: npx agentmash login/);
  } finally {
    await server.close();
  }
});

test('logout takes the plugin out, and whatever an earlier login left in Cursor\'s files, and nothing of the person\'s', async () => {
  const server = await startServer();
  const m = cursorOnly();
  try {
    await login(server, m, noPlugins());
    await login(server, m);
    // and an entry of ours back in hooks.json, as a login from a CLI without the plugin would put it
    await login(server, m, noPlugins());
    const out = await run(['logout'], m.env);
    assert.equal(out.code, 0, out.stderr);
    assert.ok(!fs.existsSync(local(m)));
    assert.ok(!fs.existsSync(path.join(m.home, '.cursor', 'plugins')), 'the folders made for it, now empty');
    assert.deepEqual(json(hooksFile(m)), THEIRS.cursorHooks);
    assert.deepEqual(json(mcpFile(m)), THEIRS.cursorMcp);
    assert.ok(!fs.existsSync(m.hookDir), 'nothing names the scripts any more');
  } finally {
    await server.close();
  }
});

test("the plugin's hooks run login's Cursor adapter when it is there, and let the edit through when it is not", async () => {
  const server = await startServer();
  const m = cursorOnly();
  try {
    await login(server, m);
    const hooks = json(path.join(local(m), 'hooks', 'hooks.json')).hooks;
    const payload = { hook_event_name: 'preToolUse', tool_name: 'Write', tool_input: { file_path: path.join(m.home, 'x.ts') }, cursor_version: '3.32.10', workspace_roots: [m.home] };
    const answered = await asCursor(hooks.preToolUse[0].command, payload, m.env, local(m));
    assert.equal(answered.code, 0, answered.stderr);
    assert.equal(JSON.parse(answered.stdout).permission, 'allow', 'no teammate in that file: the adapter lets it through, in Cursor\'s words');

    fs.rmSync(m.hookDir, { recursive: true });
    const fallback = await asCursor(hooks.preToolUse[0].command, payload, m.env, local(m));
    assert.equal(fallback.code, 0);
    assert.equal(fallback.stdout, '{"permission":"allow"}\n', 'never blocked by a machine that is not signed in');
    const report = await asCursor(hooks.afterFileEdit[0].command, { ...payload, hook_event_name: 'afterFileEdit' }, m.env, local(m));
    assert.equal(report.code, 0);
  } finally {
    await server.close();
  }
});

test('a CLI with no plugin for Cursor connects it straight into its own files, as before', async () => {
  const server = await startServer();
  const m = cursorOnly();
  try {
    const out = await login(server, m, noPlugins());
    assert.match(out.stdout, shownHere(/Cursor\s+connected\s+~\/\.cursor\/hooks\.json/));
    assert.ok(!fs.existsSync(local(m)));
    assert.ok(runsOurs(json(hooksFile(m)).hooks.preToolUse));
  } finally {
    await server.close();
  }
});
