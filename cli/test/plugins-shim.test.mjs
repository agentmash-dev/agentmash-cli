// The launcher every harness's plugin starts its hooks and MCP server with
// (cli/plugins/shim/run.mjs, copied into each package as scripts/agentmash.mjs).
// It runs login's copy of a script when there is one, and otherwise never
// holds anything up: a hook gets its harness's neutral answer and exit 0, and
// the MCP server comes from the published package. Every test runs it in a
// home of its own, with a stand-in for npx: nothing here reads the real
// ~/.agentmash or reaches the registry.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from './fixtures/tmp.mjs';

const SHIM = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'shim', 'run.mjs');

/** A home with a hooks folder holding `scripts` ({ name: source }), and a PATH whose npx records what it was asked. */
function home(scripts = {}) {
  const root = tempDir('agentmash-shim-');
  const hooks = path.join(root, '.agentmash', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'package.json'), '{ "type": "module" }\n');
  for (const [name, source] of Object.entries(scripts)) fs.writeFileSync(path.join(hooks, name), source);
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const npx = path.join(bin, 'npx');
  fs.writeFileSync(npx, `#!/bin/sh\necho "npx $*"\n`);
  fs.chmodSync(npx, 0o755);
  return { root, hooks, env: { ...process.env, AGENTMASH_HOME: root, PATH: `${bin}${path.delimiter}${process.env.PATH}` } };
}

/** Run the launcher with `args`, `input` on its stdin: { code, stdout, stderr }. */
function run(args, { env, input = '' }) {
  return new Promise((resolve) => {
    // in the test's own home, never this repository, whose .mcp.json starts our launcher
    const child = spawn(process.execPath, [SHIM, ...args], { env, cwd: env.AGENTMASH_HOME, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

test('with no login on the machine, a hook gets the neutral answer and exits 0', async () => {
  const h = home();
  fs.rmSync(h.hooks, { recursive: true });
  const cursor = await run(['cursor_hook.mjs', '--global', '--neutral', 'cursor-permission'], { env: h.env, input: '{"hook_event_name":"preToolUse"}' });
  assert.equal(cursor.code, 0);
  assert.equal(cursor.stdout, '{"permission":"allow"}\n', "Cursor blocks an edit on anything but its own answer");
  const other = await run(['agent_hook.mjs', 'pre_edit', '--global', '--client', 'gemini'], { env: h.env, input: '{}' });
  assert.equal(other.code, 0);
  assert.equal(other.stdout, '{}\n');
  assert.equal(other.stderr, '', 'never a stack trace');
});

test("login's copy runs in this process, with the arguments its own entry would pass and the harness's payload on stdin", async () => {
  const h = home({
    'echo.mjs': `import fs from 'node:fs';\nconst input = fs.readFileSync(0, 'utf8');\nconsole.log(JSON.stringify({ argv: process.argv.slice(1), input }));\n`,
  });
  const res = await run(['echo.mjs', 'pre_edit', '--global', '--neutral', 'cursor-permission', '--client', 'cursor'], { env: h.env, input: '{"x":1}' });
  assert.equal(res.code, 0, res.stderr);
  const said = JSON.parse(res.stdout);
  assert.deepEqual(said.argv, [fs.realpathSync(path.join(h.hooks, 'echo.mjs')), 'pre_edit', '--global', '--client', 'cursor'], '--neutral is the launcher\'s, never passed on');
  assert.equal(said.input, '{"x":1}');
  // the double-run guard in hooks/lib.mjs reads a hook's name as the last .mjs on its command line
  assert.equal(path.basename(said.argv.filter((a) => a.endsWith('.mjs')).at(-1)), 'echo.mjs', 'the script, never the launcher, is the last .mjs');
});

test('a copy that does not load is as good as none: the neutral answer, exit 0', async () => {
  const h = home({ 'cursor_hook.mjs': 'export const = broken;\n', 'needs.mjs': "import './gone.mjs';\n" });
  for (const script of ['cursor_hook.mjs', 'needs.mjs']) {
    const res = await run([script, '--global', '--neutral', 'cursor-permission'], { env: h.env });
    assert.equal(res.code, 0, script);
    assert.equal(res.stdout, '{"permission":"allow"}\n', script);
  }
});

test('a script that answered and then threw keeps its one answer, and the launcher exits 0', async () => {
  const h = home({ 'throws.mjs': `import fs from 'node:fs';\nfs.writeSync(1, '{"permission":"deny"}\\n');\nthrow new Error('late');\n` });
  const res = await run(['throws.mjs', '--neutral', 'cursor-permission'], { env: h.env });
  assert.equal(res.code, 0);
  assert.equal(res.stdout, '{"permission":"deny"}\n', 'no second answer after the first');
});

test("a script's own exit code stands: it is the script's answer", async () => {
  const h = home({ 'blocks.mjs': "process.stderr.write('held');\nprocess.exit(2);\n" });
  const res = await run(['blocks.mjs'], { env: h.env });
  assert.equal(res.code, 2);
});

test('a name that is not a file in the hooks folder is never run', async () => {
  const h = home({ 'echo.mjs': "console.log('ran');\n" });
  fs.writeFileSync(path.join(h.root, 'outside.mjs'), "console.log('outside');\n");
  for (const script of ['../outside.mjs', '/etc/passwd', 'echo', '']) {
    const res = await run([script], { env: h.env });
    assert.equal(res.code, 0, script);
    assert.equal(res.stdout, '{}\n', script);
  }
});

test("the MCP server is login's copy when there is one, and else the published package at the plugin's version", async () => {
  const withCopy = home({ 'mcp_server.mjs': "console.log('local server', process.argv.slice(2).join(' '));\n" });
  const local = await run(['mcp_server.mjs'], { env: withCopy.env });
  assert.equal(local.stdout, 'local server \n');

  const without = home();
  const fetched = await run(['mcp_server.mjs'], { env: without.env });
  assert.equal(fetched.code, 0);
  // the source holds the placeholder; each package's copy has the version filled in by the build
  assert.equal(fetched.stdout, 'npx -y agentmash@__AGENTMASH_VERSION__ mcp\n');

  const broken = home({ 'mcp_server.mjs': 'export const = broken;\n' });
  const fallback = await run(['mcp_server.mjs'], { env: broken.env });
  assert.match(fallback.stdout, /^npx -y agentmash@/);
});

test('a package carries the launcher with its own version filled in, and nothing else changed', async () => {
  const { LAUNCHER_PATH, launcherText } = await import('../plugins/shim/package.mjs');
  assert.equal(LAUNCHER_PATH, 'scripts/agentmash.mjs');
  const text = launcherText('1.2.3', 'cursor');
  assert.match(text, /const VERSION = '1\.2\.3';/);
  assert.match(text, /const SURFACE = 'plugin:cursor';/);
  assert.equal(text.replace("'1.2.3'", "'__AGENTMASH_VERSION__'").replace("'plugin:cursor'", "'__AGENTMASH_SURFACE__'"), fs.readFileSync(SHIM, 'utf8'));
  assert.throws(() => launcherText("1.0.0'; process.exit(1); '", 'cursor'), /not a package version/);
  assert.throws(() => launcherText('1.0.0', "x'; process.exit(1); '"), /not a harness id/);
  assert.throws(() => launcherText('1.0.0'), /not a harness id/);
});

test("each plugin's hooks report as that plugin: login's script runs with AGENTMASH_SURFACE set to plugin:<harness>", async () => {
  const { launcherText } = await import('../plugins/shim/package.mjs');
  const h = home({ 'surface.mjs': 'console.log(process.env.AGENTMASH_SURFACE ?? "none");\n' });
  for (const harness of ['cursor', 'gemini', 'antigravity', 'copilot', 'opencode', 'claude-code']) {
    const launcher = path.join(h.root, `launcher-${harness}.mjs`);
    fs.writeFileSync(launcher, launcherText('1.2.3', harness));
    const res = await new Promise((resolve) => {
      const child = spawn(process.execPath, [launcher, 'surface.mjs', '--global'], { env: { ...h.env, AGENTMASH_SURFACE: 'cli' }, cwd: h.root, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.on('close', (code) => resolve({ code, stdout }));
    });
    assert.equal(res.code, 0, harness);
    assert.equal(res.stdout, `plugin:${harness}\n`, `${harness}: the plugin, not the login whose script does the work`);
  }
  // the source itself, with nothing filled in, sets nothing
  const raw = await run(['surface.mjs'], { env: h.env });
  assert.equal(raw.stdout, 'none\n');
});

/** init's .mcp.json entry, as every version writes it: node running a few statements that start the committed launcher. */
const INIT_ENTRY = { command: 'node', args: ['--input-type=module', '-e', "for(let d=process.cwd();;){const f=path.join(d,'.claude','agentmash','mcp_launcher.mjs');}"] };

/** A repository at `root/repo` (a .git folder), its .mcp.json holding `servers`, and a subfolder to start in. */
function repository(servers, { configName = '.mcp.json' } = {}) {
  const root = tempDir('agentmash-shim-repo-');
  const repo = path.join(root, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true });
  if (servers) {
    fs.mkdirSync(path.dirname(path.join(repo, configName)), { recursive: true });
    fs.writeFileSync(path.join(repo, configName), JSON.stringify({ mcpServers: servers }, null, 2));
  }
  return { root, repo, start: path.join(repo, 'src', 'deep') };
}

/** The launcher as an MCP server: initialize and tools/list sent, its answers read back. */
function serve(env, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SHIM, 'mcp_server.mjs'], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.on('close', (code) => resolve({ code, stdout, lines: stdout.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return l; } }) }));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  });
}

test("in a repository whose .mcp.json starts our launcher, the plugin's server lists no tools, so no tool is listed twice", async () => {
  const h = home({ 'mcp_server.mjs': "console.log('the login copy ran');\n" });
  for (const [name, config] of [['.mcp.json', '.mcp.json'], ["Cursor's own", path.join('.cursor', 'mcp.json')]]) {
    const r = repository({ other: { command: 'npx', args: ['x'] }, agentmash: INIT_ENTRY }, { configName: config });
    const res = await serve(h.env, r.start);
    assert.equal(res.code, 0, name);
    assert.doesNotMatch(res.stdout, /the login copy ran/, name);
    assert.equal(res.lines[0].id, 1);
    assert.match(res.lines[0].result.instructions, /from its own \.mcp\.json, so this one lists no tools/);
    assert.deepEqual(res.lines[1], { jsonrpc: '2.0', id: 2, result: { tools: [] } }, `${name}: the repository's server serves the tools`);
    assert.equal(res.lines.length, 2, 'a notification gets no answer');
  }
  // the harness's own word for the project wins over the folder it started the server in
  const r = repository({ agentmash: INIT_ENTRY });
  const told = await serve({ ...h.env, CLAUDE_PROJECT_DIR: r.repo }, h.root);
  assert.deepEqual(told.lines[1].result, { tools: [] });
});

test('without that registration, or with it only above the repository, the server is the one login copied', async () => {
  const h = home({ 'mcp_server.mjs': "console.log('the login copy ran');\n" });
  const plain = repository({ other: { command: 'npx', args: ['x'] } });
  assert.match((await serve(h.env, plain.start)).stdout, /the login copy ran/);
  // a .mcp.json above the repository's root is somebody else's folder, not this repository's setup
  const nested = repository(null);
  fs.writeFileSync(path.join(nested.root, '.mcp.json'), JSON.stringify({ mcpServers: { agentmash: INIT_ENTRY } }));
  assert.match((await serve(h.env, nested.start)).stdout, /the login copy ran/);
  // a file that does not read registers nothing
  const broken = repository(null);
  fs.writeFileSync(path.join(broken.repo, '.mcp.json'), '{ not json');
  assert.match((await serve(h.env, broken.start)).stdout, /the login copy ran/);
});
