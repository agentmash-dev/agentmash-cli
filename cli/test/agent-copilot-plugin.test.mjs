// GitHub Copilot with the agentmash plugin: generated into
// cli/plugins/copilot/agentmash in the Agent Plugins layout the Copilot CLI and
// VS Code both read, and installed by login through `copilot plugin install`
// where the Copilot CLI is. It carries the commands and the MCP server; the
// hooks stay in ~/.copilot/hooks/agentmash.json, which VS Code reads too
// (tools.test.mjs covers that file). Every test runs in a home of its own with
// a stand-in copilot that does to ~/.copilot/installed-plugins what the CLI's
// install and uninstall do (cli-plugin-reference): nothing here touches the
// real ~/.copilot, and the Copilot CLI itself is not run.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLI_DIR, json, machine, run, runsOurs, startServer } from './fixtures/machine.mjs';
import { filesIn, sameTree } from '../agents/_plugin.mjs';
import { MODEL_INVOCABLE } from '../plugins/source/plugin.mjs';

const PACKAGE = path.join(CLI_DIR, 'plugins', 'copilot', 'agentmash');

const COPILOT = `
  const [cmd, sub, arg] = process.argv.slice(2);
  if (cmd === '--version') { console.log('GitHub Copilot CLI 1.1.4.'); process.exit(0); }
  const root = path.join(process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot'), 'installed-plugins');
  if (cmd === 'plugin' && sub === 'install') {
    const to = path.join(root, '_direct', 'local-' + path.basename(path.dirname(path.dirname(arg))));
    fs.rmSync(to, { recursive: true, force: true });
    fs.cpSync(arg, to, { recursive: true });
  }
  if (cmd === 'plugin' && sub === 'uninstall') {
    for (const d of fs.existsSync(path.join(root, '_direct')) ? fs.readdirSync(path.join(root, '_direct')) : []) {
      const dir = path.join(root, '_direct', d);
      if (JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')).name === arg) fs.rmSync(dir, { recursive: true, force: true });
    }
  }`;

const copilotMachine = () => machine({ with: ['copilot'], codex: false, cursor: false, copilot: true, scripts: { copilot: COPILOT } });
const login = (server, m) => run(['login', '--server', server.url, '--no-open'], m.env);
const installed = (m) => path.join(m.home, '.copilot', 'installed-plugins', '_direct', 'local-plugins');

test('the package is an Agent Plugin: the commands as skills behind the plugin name, the MCP server through the launcher, and no hooks', () => {
  const manifest = json(path.join(PACKAGE, 'plugin.json'));
  assert.equal(manifest.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.equal(manifest.name, 'agentmash');
  for (const name of fs.readdirSync(path.join(PACKAGE, 'skills'))) {
    const text = fs.readFileSync(path.join(PACKAGE, 'skills', name, 'SKILL.md'), 'utf8');
    assert.equal(/^disable-model-invocation: true$/m.test(text), !MODEL_INVOCABLE.has(name), name);
  }
  assert.match(fs.readFileSync(path.join(PACKAGE, 'skills', 'mash-help', 'SKILL.md'), 'utf8'), /Type `\/agentmash:` and the name, for example `\/agentmash:mash`/);
  assert.deepEqual(json(path.join(PACKAGE, 'mcp.json')).mcpServers.agentmash, { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/scripts/agentmash.mjs', 'mcp_server.mjs'] });
  assert.ok(!fs.existsSync(path.join(PACKAGE, 'com.github.copilot')), 'the hooks stay in ~/.copilot/hooks, which VS Code runs too');
  for (const file of filesIn(PACKAGE)) assert.ok(!runsOurs(fs.readFileSync(path.join(PACKAGE, file), 'utf8')), file);
  assert.match(fs.readFileSync(path.join(PACKAGE, 'scripts', 'agentmash.mjs'), 'utf8'), /^const SURFACE = 'plugin:copilot';$/m, 'its MCP server reports as the Copilot plugin');
});

test('login installs the commands through the Copilot CLI, keeps the hooks file both clients read, and installs once', async () => {
  const server = await startServer();
  const m = copilotMachine();
  try {
    const out = await login(server, m);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, /GitHub Copilot\s+connected/);
    assert.match(out.stdout, /the Copilot CLI has the agentmash commands as \/agentmash:mash and the rest/);
    assert.ok(m.calls().some((c) => c === `copilot ${JSON.stringify(['plugin', 'install', path.join(m.home, '.agentmash', 'plugins', 'copilot', 'agentmash')])}`));
    assert.ok(sameTree(PACKAGE, installed(m)));
    assert.ok(runsOurs(json(path.join(m.home, '.copilot', 'hooks', 'agentmash.json'))), 'the hooks, where VS Code and the CLI both read them');
    assert.equal(json(path.join(m.home, '.copilot', 'mcp-config.json')).mcpServers.agentmash.type, 'local', "VS Code's Copilot reads the server here");

    const again = await login(server, m);
    assert.match(again.stdout, /GitHub Copilot\s+already connected/);
    assert.equal(m.calls().filter((c) => c.startsWith('copilot ["plugin","install"')).length, 1);

    const tools = await run(['tools'], m.env, m.home);
    assert.match(tools.stdout, /copilot\s+GitHub Copilot\s+found · GitHub Copilot CLI 1\.1\.4\.\s+connected · plugin/);
    const doctor = await run(['doctor'], m.env, m.home);
    assert.match(doctor.stdout, /the agentmash commands are installed in the Copilot CLI as a plugin/);

    const out2 = await run(['logout'], m.env);
    assert.equal(out2.code, 0, out2.stderr);
    assert.ok(m.calls().includes('copilot ["plugin","uninstall","agentmash"]'));
    assert.ok(!fs.existsSync(installed(m)));
    assert.ok(!fs.existsSync(path.join(m.home, '.agentmash', 'plugins')));
  } finally {
    await server.close();
  }
});

test("a plugin from a Copilot marketplace is kept: login installs none of its own, and logout leaves it", async () => {
  const server = await startServer();
  const m = copilotMachine();
  try {
    const market = path.join(m.home, '.copilot', 'installed-plugins', 'agentmash-dev', 'agentmash');
    fs.cpSync(PACKAGE, market, { recursive: true });
    const out = await login(server, m);
    assert.match(out.stdout, /the agentmash plugin from a Copilot marketplace is installed .* login keeps that one/);
    assert.ok(!m.calls().some((c) => c.startsWith('copilot ["plugin","install"')));
    await run(['logout'], m.env);
    assert.ok(fs.existsSync(market));
  } finally {
    await server.close();
  }
});
