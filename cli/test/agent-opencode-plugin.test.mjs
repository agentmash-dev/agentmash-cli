// OpenCode 2 with the agentmash plugin: generated into cli/plugins/opencode/agentmash (server.js, the
// launcher), put by login in OpenCode's plugin folder beside the OpenCode 1 plugin agent-opencode.test.mjs
// covers, which comes out where `opencode --version` says 2. The plugin itself is run here with a stand-in for
// OpenCode's plugin context, built from the types in anomalyco/opencode (packages/plugin/src/promise): nothing
// here runs OpenCode, or reads or writes a real ~/.config/opencode.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLI_DIR, machine, run, shownHere, startServer } from './fixtures/machine.mjs';
import { tempDir } from './fixtures/tmp.mjs';
import { sameTree } from '../agents/_plugin.mjs';

const PACKAGE = path.join(CLI_DIR, 'plugins', 'opencode', 'agentmash');
const opencodeAt = (version) => `if (process.argv[2] === '--version') console.log('${version}');`;

function opencodeMachine(version) {
  const m = machine({ with: ['opencode'], codex: false, cursor: false, copilot: false, scripts: { opencode: opencodeAt(version) } });
  const config = path.join(m.home, '.config', 'opencode');
  return { ...m, config, v2: path.join(config, 'plugin', 'agentmash'), v1: path.join(config, 'plugin', 'agentmash.js') };
}
const login = (server, m) => run(['login', '--server', server.url, '--no-open'], m.env);

/** OpenCode 2's plugin context, as much of it as the plugin uses: what it registers is kept to be called. */
function context(directory) {
  const hooks = {};
  const commands = [];
  const prompts = [];
  return {
    hooks,
    commands,
    prompts,
    ctx: {
      location: { directory },
      command: { transform: async (fn) => fn({ add: (c) => commands.push(c) }) },
      tool: { hook: async (name, fn) => (hooks[`tool:${name}`] = fn) },
      session: { hook: async (name, fn) => (hooks[`session:${name}`] = fn), prompt: async (p) => prompts.push(p) },
      event: { subscribe: () => ({ async *[Symbol.asyncIterator]() {} }) },
    },
  };
}

test('the package is an OpenCode 2 plugin: a default { id, setup } with no dependency, the launcher, and no exports field', async () => {
  const plugin = (await import(pathToFileURL(path.join(PACKAGE, 'server.js')).href)).default;
  assert.equal(plugin.id, 'agentmash');
  assert.equal(typeof plugin.setup, 'function');
  assert.doesNotMatch(fs.readFileSync(path.join(PACKAGE, 'server.js'), 'utf8'), /from '@opencode|require\(/, 'nothing to install');
  const pkg = JSON.parse(fs.readFileSync(path.join(PACKAGE, 'package.json'), 'utf8'));
  assert.equal(pkg.exports, undefined, 'without exports OpenCode takes server.js as the server part');
  assert.match(fs.readFileSync(path.join(PACKAGE, 'scripts', 'agentmash.mjs'), 'utf8'), /^const SURFACE = 'plugin:opencode';$/m);
});

test('setup registers every command, typed as /<name>, and the hooks; a command sends its text with what was typed', async () => {
  const plugin = (await import(pathToFileURL(path.join(PACKAGE, 'server.js')).href)).default;
  const c = context(tempDir('agentmash-oc-dir-'));
  const cleanup = await plugin.setup(c.ctx);
  assert.deepEqual(c.commands.map((x) => x.name).sort(), fs.readdirSync(path.join(CLI_DIR, 'plugins', 'source', 'commands')).sort());
  assert.deepEqual(Object.keys(c.hooks).sort(), ['session:prompt', 'tool:execute.after', 'tool:execute.before']);
  const claim = c.commands.find((x) => x.name === 'claim');
  await claim.execute({ sessionID: 's1', prompt: { text: 'src/api/' }, delivery: 'queue' });
  assert.equal(c.prompts[0].sessionID, 's1');
  assert.match(c.prompts[0].text, /^# claim\n[\s\S]*\n\nArguments: src\/api\/$/);
  assert.match(c.commands.find((x) => x.name === 'mash-help').description, /OpenCode/);
  await cleanup();
});

test('before an edit the plugin asks login\'s hook through the launcher, refuses on its word, and lets everything through without it', async () => {
  const plugin = (await import(pathToFileURL(path.join(PACKAGE, 'server.js')).href)).default;
  const home = tempDir('agentmash-oc-home-');
  const hooks = path.join(home, '.agentmash', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'package.json'), '{ "type": "module" }\n');
  // login's generic hook, answering as the opencode dialect does: a refusal for src/a.ts, nothing else
  fs.writeFileSync(
    path.join(hooks, 'agent_hook.mjs'),
    "import fs from 'node:fs'; const p = JSON.parse(fs.readFileSync(0, 'utf8'));\n" +
      "if (process.argv[2] === 'pre_edit' && p.output?.args?.filePath === 'src/a.ts' && process.env.AGENTMASH_SURFACE === 'plugin:opencode' && p.input.tool === 'apply_patch') console.log(JSON.stringify({ decision: 'deny', reason: 'kofi is in src/a.ts' }));\n"
  );
  const saved = process.env.AGENTMASH_HOME;
  process.env.AGENTMASH_HOME = home;
  try {
    const c = context(home);
    await plugin.setup(c.ctx);
    const before = c.hooks['tool:execute.before'];
    // OpenCode 2's patch is OpenCode 1's apply_patch to the dialect
    await assert.rejects(before({ tool: 'patch', sessionID: 's1', id: 'c1', input: { filePath: 'src/a.ts' } }), /kofi is in src\/a\.ts/);
    await before({ tool: 'patch', sessionID: 's1', id: 'c2', input: { filePath: 'src/b.ts' } });
    await before({ tool: 'read', sessionID: 's1', id: 'c3', input: { filePath: 'src/a.ts' } });
    fs.rmSync(hooks, { recursive: true });
    await before({ tool: 'patch', sessionID: 's1', id: 'c4', input: { filePath: 'src/a.ts' } });
  } finally {
    if (saved === undefined) delete process.env.AGENTMASH_HOME;
    else process.env.AGENTMASH_HOME = saved;
  }
});

test('login on OpenCode 2 puts the plugin in its plugin folder and takes the OpenCode 1 plugin out; logout takes it out', async () => {
  const server = await startServer();
  const m = opencodeMachine('2.4.4');
  try {
    fs.mkdirSync(path.dirname(m.v1), { recursive: true });
    const first = await run(['login', '--server', server.url, '--no-open'], { ...m.env, AGENTMASH_PLUGINS_DIR: tempDir('agentmash-no-plugins-') });
    assert.equal(first.code, 0, first.stderr);
    assert.ok(fs.existsSync(m.v1), 'an older CLI wrote the OpenCode 1 plugin');
    const out = await login(server, m);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, shownHere(/OpenCode\s+connected\s+~\/\.config\/opencode\/plugin\/agentmash/));
    assert.ok(sameTree(PACKAGE, m.v2));
    assert.ok(!fs.existsSync(m.v1), 'OpenCode 2 runs no v1 plugin, and warns about one');
    const doctor = await run(['doctor'], m.env, m.home);
    assert.match(doctor.stdout, shownHere(/OpenCode: hooks in the agentmash plugin, ~\/\.config\/opencode\/plugin\/agentmash \(4 events\) · MCP server registered/));
    const gone = await run(['logout'], m.env);
    assert.equal(gone.code, 0, gone.stderr);
    assert.ok(!fs.existsSync(m.v2));
  } finally {
    await server.close();
  }
});

test('login on OpenCode 1 keeps its plugin and adds the folder OpenCode 1 never reads', async () => {
  const server = await startServer();
  const m = opencodeMachine('1.18.34');
  try {
    const out = await login(server, m);
    assert.equal(out.code, 0, out.stderr);
    assert.ok(fs.existsSync(m.v1));
    assert.ok(sameTree(PACKAGE, m.v2));
    await run(['logout'], m.env);
    assert.ok(!fs.existsSync(m.v1) && !fs.existsSync(m.v2));
  } finally {
    await server.close();
  }
});
