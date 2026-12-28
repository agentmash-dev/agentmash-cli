// Gemini CLI with the agentmash extension: generated into
// cli/plugins/gemini/agentmash, installed by login through Gemini CLI's own
// `gemini extensions install` from a copy in ~/.agentmash/plugins, with the
// entries an earlier login wrote into ~/.gemini/settings.json taken out
// (the file kept first), and the gallery's copy kept when it is there.
// agent-gemini.test.mjs covers the direct form, which is still what login
// writes whenever the extension is not installed. Every test runs in a home
// of its own, with a stand-in `gemini` that does what Gemini CLI's install
// and uninstall do to the extensions folder (extension-manager.ts): no test
// reads or writes a real ~/.gemini, and Gemini CLI itself is not run.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CLI_DIR, baseEnv, json, machine, run, runsOurs, shownHere, startServer } from './fixtures/machine.mjs';
import { tempDir } from './fixtures/tmp.mjs';
import { parseToml } from '../toml.mjs';
import { filesIn, sameTree } from '../agents/_plugin.mjs';
import { MODEL_INVOCABLE } from '../plugins/source/plugin.mjs';
import { TOKENS } from '../theme/theme.mjs';

const PACKAGE = path.join(CLI_DIR, 'plugins', 'gemini', 'agentmash');
const POSIX = process.platform !== 'win32';

/**
 * Gemini CLI's install and uninstall, as they leave the extensions folder: a
 * copy of the source under its manifest's name, with the install record
 * beside it. GEMINI_REFUSES=1 answers the trust question with no, as a person
 * may, or as a run with no terminal does.
 */
const GEMINI = `
  const [cmd, sub, arg] = process.argv.slice(2);
  if (cmd === '--version') { console.log('0.72.0'); process.exit(0); }
  const dir = path.join(os.homedir(), '.gemini', 'extensions');
  if (cmd === 'extensions' && sub === 'install') {
    if (process.env.GEMINI_REFUSES === '1') { console.error('Installation aborted: Folder "' + arg + '" is not trusted.'); process.exit(1); }
    const name = JSON.parse(fs.readFileSync(path.join(arg, 'gemini-extension.json'), 'utf8')).name;
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    fs.cpSync(arg, path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, name, '.gemini-extension-install.json'), JSON.stringify({ source: path.resolve(arg), type: 'local' }, null, 2));
  }
  if (cmd === 'extensions' && sub === 'uninstall') fs.rmSync(path.join(dir, arg), { recursive: true, force: true });`;

const THEIRS = {
  general: { preferredEditor: 'vim' },
  mcpServers: { github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] } },
};

function geminiMachine() {
  const m = machine({ with: ['gemini'], codex: false, cursor: false, copilot: false, scripts: { gemini: GEMINI } });
  const file = path.join(m.home, '.gemini', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(THEIRS, null, 2) + '\n');
  return { ...m, file, extension: path.join(m.home, '.gemini', 'extensions', 'agentmash'), stable: path.join(m.home, '.agentmash', 'plugins', 'gemini', 'agentmash') };
}

const login = (server, m, env = {}) => run(['login', '--server', server.url, '--no-open'], { ...m.env, ...env });
const noPlugins = () => ({ AGENTMASH_PLUGINS_DIR: tempDir('agentmash-no-plugins-') });
const installs = (m) => m.calls().filter((c) => c.startsWith('gemini ["extensions","install"'));

test('the package is a Gemini CLI extension: its manifest, a typed command for each command, skills for the four the model may use, the hooks and a theme', () => {
  const manifest = json(path.join(PACKAGE, 'gemini-extension.json'));
  assert.equal(manifest.name, 'agentmash', 'the folder name Gemini CLI expects');
  assert.equal(manifest.version, json(path.join(CLI_DIR, 'package.json')).version);
  assert.equal(manifest.contextFileName, 'GEMINI.md');
  assert.ok(fs.existsSync(path.join(PACKAGE, 'GEMINI.md')));
  assert.deepEqual(manifest.mcpServers.agentmash, { command: 'node', args: ['${extensionPath}${/}scripts${/}agentmash.mjs', 'mcp_server.mjs'] });
  const [theme] = manifest.themes;
  assert.equal(theme.type, 'custom');
  assert.equal(theme.text.link, `#${TOKENS.blue.map((v) => v.toString(16).padStart(2, '0')).join('')}`, 'the brand blue of the terminal theme');

  const commands = fs.readdirSync(path.join(PACKAGE, 'commands')).map((f) => f.replace(/\.toml$/, '')).sort();
  const sourceCommands = fs.readdirSync(path.join(CLI_DIR, 'plugins', 'source', 'commands')).sort();
  assert.deepEqual(commands, sourceCommands, 'every command can be typed');
  for (const name of commands) {
    const toml = parseToml(fs.readFileSync(path.join(PACKAGE, 'commands', `${name}.toml`), 'utf8')).value;
    assert.ok(toml.description, name);
    assert.match(toml.prompt, new RegExp(`^# ${name}\\n`), `${name}: the command's own text`);
    assert.doesNotMatch(toml.prompt, /\{\{|!\{|@\{/, `${name}: nothing Gemini CLI would fill, run or inline`);
  }
  assert.deepEqual(fs.readdirSync(path.join(PACKAGE, 'skills')).sort(), [...MODEL_INVOCABLE].sort(), 'Gemini CLI cannot keep a skill from the model, so only these four are skills');

  const { hooks } = json(path.join(PACKAGE, 'hooks', 'hooks.json'));
  assert.deepEqual(Object.keys(hooks), ['BeforeTool', 'AfterTool', 'BeforeAgent', 'SessionStart', 'SessionEnd']);
  assert.equal(hooks.BeforeTool[0].matcher, '^(write_file|replace)$');
  for (const group of Object.values(hooks).flat()) {
    for (const hook of group.hooks) {
      assert.match(hook.command, /^node "\$\{extensionPath\}\$\{\/\}scripts\$\{\/\}agentmash\.mjs" agent_hook\.mjs \w+ --global --client gemini$/);
      assert.match(hook.name, /^agentmash-/);
    }
  }
  for (const file of filesIn(PACKAGE)) assert.ok(!runsOurs(fs.readFileSync(path.join(PACKAGE, file), 'utf8')), `${file} names no path of this machine`);
  assert.match(fs.readFileSync(path.join(PACKAGE, 'scripts', 'agentmash.mjs'), 'utf8'), /^const SURFACE = 'plugin:gemini';$/m, 'its hooks report as the Gemini CLI plugin');
});

test('login installs the extension through Gemini CLI and takes out the entries an earlier login wrote into settings.json, keeping the file first', async () => {
  const server = await startServer();
  const m = geminiMachine();
  try {
    await login(server, m, noPlugins());
    assert.ok(runsOurs(json(m.file)), 'the direct form, to begin with');
    const direct = fs.readFileSync(m.file, 'utf8');

    const out = await login(server, m);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, shownHere(/Gemini CLI\s+connected\s+~\/\.gemini\/extensions\/agentmash/));
    assert.match(out.stdout, /Gemini CLI reads extensions as it starts: restart it/);
    assert.deepEqual(installs(m), [`gemini ${JSON.stringify(['extensions', 'install', m.stable, '--consent'])}`]);
    assert.ok(sameTree(PACKAGE, m.extension, (f) => f === '.gemini-extension-install.json'));
    assert.ok(sameTree(PACKAGE, m.stable), 'the copy Gemini CLI installs and updates from');
    assert.deepEqual(json(m.file), THEIRS, 'their settings, and none of ours: each hook runs once');
    assert.equal(fs.readFileSync(`${m.file}.before-agentmash-plugin`, 'utf8'), direct);

    const again = await login(server, m);
    assert.match(again.stdout, /Gemini CLI\s+already connected/);
    assert.equal(installs(m).length, 1, 'an extension that is current is not installed again');

    const doctor = await run(['doctor'], m.env, m.home);
    assert.match(doctor.stdout, shownHere(/Gemini CLI: hooks in the agentmash extension, ~\/\.gemini\/extensions\/agentmash \(5 events\) · MCP server registered/));
    const tools = await run(['tools'], m.env, m.home);
    assert.match(tools.stdout, /gemini\s+Gemini CLI\s+found · 0\.72\.0\s+connected · plugin/);
  } finally {
    await server.close();
  }
});

test('when Gemini CLI does not install it (the trust question answered no), login connects Gemini CLI as before and says how to install the extension', async () => {
  const server = await startServer();
  const m = geminiMachine();
  try {
    const out = await login(server, m, { GEMINI_REFUSES: '1' });
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, shownHere(/Gemini CLI\s+connected\s+~\/\.gemini\/settings\.json/));
    assert.match(out.stdout, shownHere(/the agentmash extension was not installed .* run: gemini extensions install ~\/\.agentmash\/plugins\/gemini\/agentmash, then npx agentmash login/));
    assert.ok(runsOurs(json(m.file)), 'the hooks are there all the same');
    assert.ok(!fs.existsSync(m.extension));
  } finally {
    await server.close();
  }
});

test("with the gallery's agentmash installed, login installs none of its own and keeps that one", async () => {
  const server = await startServer();
  const m = geminiMachine();
  try {
    await login(server, m, noPlugins());
    fs.cpSync(PACKAGE, m.extension, { recursive: true });
    fs.writeFileSync(path.join(m.extension, '.gemini-extension-install.json'), JSON.stringify({ source: 'https://github.com/agentmash-dev/agentmash-gemini', type: 'git' }));
    const out = await login(server, m);
    assert.match(out.stdout, /the agentmash extension from the Gemini CLI gallery is installed .* login keeps that one and installs none of its own/);
    assert.deepEqual(installs(m), []);
    assert.deepEqual(json(m.file), THEIRS);
    const doctor = await run(['doctor'], m.env, m.home);
    assert.match(doctor.stdout, /installed from the Gemini CLI gallery, which logout leaves to you/);
  } finally {
    await server.close();
  }
});

test('logout uninstalls the extension through Gemini CLI and takes out whatever an earlier login left in settings.json', async () => {
  const server = await startServer();
  const m = geminiMachine();
  try {
    await login(server, m);
    // an entry of ours back in settings.json, as a login from a CLI without the extension would put it
    await login(server, m, noPlugins());
    const out = await run(['logout'], m.env);
    assert.equal(out.code, 0, out.stderr);
    assert.ok(m.calls().includes(`gemini ${JSON.stringify(['extensions', 'uninstall', 'agentmash'])}`), m.calls().join('\n') + out.stdout);
    assert.ok(!fs.existsSync(m.extension));
    assert.ok(!fs.existsSync(path.join(m.home, '.agentmash', 'plugins')));
    assert.deepEqual(json(m.file), THEIRS);
  } finally {
    await server.close();
  }
});

test("the extension's hooks run login's generic hook when it is there, and give Gemini CLI an empty answer when it is not", { skip: !POSIX && 'Gemini CLI runs hooks with bash -c here' }, async () => {
  const server = await startServer();
  const m = geminiMachine();
  try {
    await login(server, m);
    const { hooks } = json(path.join(m.extension, 'hooks', 'hooks.json'));
    // what Gemini CLI does to the command before it runs it
    const command = hooks.BeforeTool[0].hooks[0].command.replaceAll('${extensionPath}', m.extension).replaceAll('${/}', '/');
    const payload = { hook_event_name: 'BeforeTool', tool_name: 'write_file', tool_input: { file_path: path.join(m.home, 'x.ts'), content: '' }, cwd: m.home, session_id: 's1' };
    const asGemini = () =>
      new Promise((resolve) => {
        const child = spawn('bash', ['-c', command], { cwd: m.home, env: { ...baseEnv, ...m.env }, stdio: ['pipe', 'pipe', 'pipe'] });
        let stdout = '';
        child.stdout.on('data', (d) => (stdout += d));
        child.on('close', (code) => resolve({ code, stdout }));
        child.stdin.end(JSON.stringify(payload));
      });
    const answered = await asGemini();
    assert.equal(answered.code, 0);
    assert.doesNotThrow(() => JSON.parse(answered.stdout || '{}'), 'JSON only: Gemini CLI reads anything else as a failure');
    fs.rmSync(m.hookDir, { recursive: true });
    const fallback = await asGemini();
    assert.equal(fallback.code, 0);
    assert.equal(fallback.stdout, '{}\n');
  } finally {
    await server.close();
  }
});
