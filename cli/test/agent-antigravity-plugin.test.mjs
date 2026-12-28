// Antigravity with the agentmash plugin: generated into
// cli/plugins/antigravity/agentmash in Antigravity's own format, installed by
// `npx agentmash tools add antigravity` through `agy plugin install` (or put
// in ~/.gemini/config/plugins by hand where there is no agy), with the
// entries an earlier connect wrote into hooks.json and mcp_config.json taken
// out, each file kept first. agent-antigravity.test.mjs covers the direct
// form. Every test runs in a home of its own with a stand-in agy that does to
// the plugins folder what agy did in a throwaway home (install copies the
// folder in and records it, uninstall takes it out): nothing here touches
// the real ~/.gemini. The real agy checked this package with
// `agy plugin validate --strict`, which the recon note records.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLI_DIR, json, machine, run, runsOurs, shownHere, startServer } from './fixtures/machine.mjs';
import { tempDir } from './fixtures/tmp.mjs';
import { filesIn, sameTree } from '../agents/_plugin.mjs';

const PACKAGE = path.join(CLI_DIR, 'plugins', 'antigravity', 'agentmash');

const AGY = `
  const [cmd, sub, arg] = process.argv.slice(2);
  if (cmd === '--version') { console.log('1.2.16'); process.exit(0); }
  const config = path.join(os.homedir(), '.gemini', 'config');
  const record = path.join(config, 'import_manifest.json');
  if (cmd === 'plugin' && sub === 'install') {
    const name = JSON.parse(fs.readFileSync(path.join(arg, 'plugin.json'), 'utf8')).name;
    fs.rmSync(path.join(config, 'plugins', name), { recursive: true, force: true });
    fs.cpSync(arg, path.join(config, 'plugins', name), { recursive: true });
    fs.writeFileSync(record, JSON.stringify({ imports: [{ name, source: 'antigravity', components: ['skills', 'rules', 'mcpServers', 'hooks'] }] }, null, 2));
  }
  if (cmd === 'plugin' && sub === 'uninstall') {
    fs.rmSync(path.join(config, 'plugins', arg), { recursive: true, force: true });
    fs.writeFileSync(record, JSON.stringify({ imports: [] }));
  }`;

const THEIR_MCP = JSON.stringify({ mcpServers: { sentry: { command: 'npx', args: ['sentry-mcp'] } } }, null, 2) + '\n';

function agyMachine({ agy = true } = {}) {
  const m = machine({ with: agy ? ['agy'] : [], codex: false, cursor: false, copilot: false, scripts: { agy: AGY } });
  const config = path.join(m.home, '.gemini', 'config');
  fs.mkdirSync(path.join(m.home, '.gemini', 'antigravity-cli'), { recursive: true });
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'mcp_config.json'), THEIR_MCP);
  return { ...m, config, plugin: path.join(config, 'plugins', 'agentmash'), hooks: path.join(config, 'hooks.json'), mcp: path.join(config, 'mcp_config.json') };
}

const add = (server, m, env = {}) => run(['tools', 'add', 'antigravity'], { ...m.env, ...env });
const noPlugins = () => ({ AGENTMASH_PLUGINS_DIR: tempDir('agentmash-no-plugins-') });

test("the package is an Antigravity plugin: a closed manifest, every command as a skill, the two hooks login always registered, no PreToolUse, and the MCP server", () => {
  const manifest = json(path.join(PACKAGE, 'plugin.json'));
  assert.equal(manifest.$schema, 'https://antigravity.google/schemas/v1/plugin.json');
  for (const field of ['name', 'displayName', 'description', 'version', 'logo', 'author']) assert.ok(manifest[field], `${field}, which the marketplace asks for`);
  assert.ok(manifest.suggestedPrompts.length <= 3);
  assert.ok(fs.existsSync(path.join(PACKAGE, manifest.logo)));
  assert.deepEqual(fs.readdirSync(path.join(PACKAGE, 'skills')).sort(), fs.readdirSync(path.join(CLI_DIR, 'plugins', 'source', 'commands')).sort());
  assert.match(fs.readFileSync(path.join(PACKAGE, 'skills', 'mash-help', 'SKILL.md'), 'utf8'), /In Antigravity the commands are skills/);
  for (const file of ['mcp.json', '.mcp.json', 'hooks/hooks.json', 'GEMINI.md', 'AGENTS.md']) assert.ok(!fs.existsSync(path.join(PACKAGE, file)), `${file}, which Antigravity ignores or warns about`);
  assert.match(fs.readFileSync(path.join(PACKAGE, 'rules', 'agentmash.md'), 'utf8'), /^---\ntrigger: always_on\n/);

  const hooks = json(path.join(PACKAGE, 'hooks.json'));
  assert.deepEqual(Object.keys(hooks), ['agentmash']);
  assert.deepEqual(Object.keys(hooks.agentmash), ['enabled', 'PostToolUse', 'PreInvocation'], 'no PreToolUse: see cli/agents/antigravity.mjs');
  assert.match(hooks.agentmash.PostToolUse[0].hooks[0].command, /^node \.\/scripts\/agentmash\.mjs agent_hook\.mjs post_edit --global --client antigravity$/);
  assert.match(hooks.agentmash.PreInvocation[0].command, /^node \.\/scripts\/agentmash\.mjs agent_hook\.mjs prompt --global --client antigravity$/);
  assert.deepEqual(json(path.join(PACKAGE, 'mcp_config.json')).mcpServers.agentmash.args, ['${PLUGIN_ROOT}/scripts/agentmash.mjs', 'mcp_server.mjs']);
  for (const file of filesIn(PACKAGE)) assert.ok(!runsOurs(fs.readFileSync(path.join(PACKAGE, file), 'utf8')), file);
  assert.match(fs.readFileSync(path.join(PACKAGE, 'scripts', 'agentmash.mjs'), 'utf8'), /^const SURFACE = 'plugin:antigravity';$/m, 'its hooks report as the Antigravity plugin');
});

test('tools add installs the plugin with agy and takes out what an earlier connect wrote, keeping each file first', async () => {
  const server = await startServer();
  const m = agyMachine();
  try {
    await add(server, m, noPlugins());
    assert.ok(runsOurs(fs.readFileSync(m.hooks, 'utf8')), 'the direct form, to begin with');
    const direct = fs.readFileSync(m.mcp, 'utf8');

    const out = await add(server, m);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, /Antigravity\s+connected/);
    assert.match(out.stdout, /restart agy, or the app/);
    assert.ok(m.calls().some((c) => c.startsWith('agy ["plugin","install"')));
    assert.ok(sameTree(PACKAGE, m.plugin));
    assert.ok(!fs.existsSync(m.hooks), 'the hooks file held only ours');
    assert.equal(fs.readFileSync(m.mcp, 'utf8'), THEIR_MCP);
    assert.equal(fs.readFileSync(`${m.mcp}.before-agentmash-plugin`, 'utf8'), direct);

    const login = await run(['login', '--server', server.url, '--no-open'], m.env);
    assert.match(login.stdout, /Antigravity\s+already connected/, 'once connected, every login keeps it up to date');
    const doctor = await run(['doctor'], m.env, m.home);
    assert.match(doctor.stdout, shownHere(/Antigravity: hooks in the agentmash plugin, ~\/\.gemini\/config\/plugins\/agentmash \(2 events\) · MCP server registered/));

    const out2 = await run(['logout'], m.env);
    assert.equal(out2.code, 0, out2.stderr);
    assert.ok(m.calls().includes('agy ["plugin","uninstall","agentmash"]'));
    assert.ok(!fs.existsSync(m.plugin));
    assert.equal(fs.readFileSync(m.mcp, 'utf8'), THEIR_MCP);
  } finally {
    await server.close();
  }
});

test('with no agy, only the app, the plugin goes into the folder the app loads global plugins from', async () => {
  const server = await startServer();
  const m = agyMachine({ agy: false });
  try {
    const out = await add(server, m);
    assert.equal(out.code, 0, out.stderr);
    assert.ok(sameTree(PACKAGE, m.plugin));
    const gone = await run(['tools', 'remove', 'antigravity'], m.env);
    assert.match(gone.stdout, /Antigravity\s+disconnected/);
    assert.ok(!fs.existsSync(m.plugin));
  } finally {
    await server.close();
  }
});

test("a plugin from Antigravity's marketplace is kept, and logout leaves it", async () => {
  const server = await startServer();
  const m = agyMachine();
  try {
    fs.cpSync(PACKAGE, m.plugin, { recursive: true });
    fs.writeFileSync(path.join(m.config, 'import_manifest.json'), JSON.stringify({ imports: [{ name: 'agentmash', source: 'antigravity-plugins-partners' }] }));
    const out = await add(server, m);
    assert.match(out.stdout, /the agentmash plugin from Antigravity's marketplace is installed .* login keeps that one/);
    assert.ok(!m.calls().some((c) => c.startsWith('agy ["plugin","install"')));
    await run(['logout'], m.env);
    assert.ok(fs.existsSync(m.plugin), "the marketplace's is the person's to remove");
  } finally {
    await server.close();
  }
});
