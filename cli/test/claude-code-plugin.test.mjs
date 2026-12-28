// The agentmash plugin in Claude Code through `npx agentmash login`, `claude`,
// `doctor` and `logout` (cli/plugins/claude-code/install.mjs): installed from
// the copy of our marketplace login keeps, login's old settings entries moved
// into it with a copy of the file kept first, exactly what we added removed,
// nothing else touched. Claude Code itself is a stand-in here that keeps its
// marketplaces and plugins where Claude Code keeps them, so no real ~/.claude
// is ever read or written, and the same tests run on a machine without it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PLUGIN_HOOKS } from '../plugins/claude-code/emitter.mjs';
import { backupName, moveHooksToPlugin, pluginForm, withoutOurHooks } from '../plugins/claude-code/install.mjs';
import { machine, run, startServer } from './fixtures/machine.mjs';
import { tempDir } from './fixtures/tmp.mjs';

/**
 * `claude plugin ...` as Claude Code answers it, kept in the files Claude Code
 * keeps (plugins/known_marketplaces.json, plugins/installed_plugins.json, and
 * enabledPlugins and extraKnownMarketplaces in settings.json), so what the CLI
 * reads back without running `claude` (pluginForm) is read from the same
 * place. A marketplace name already registered from another source is refused
 * with Claude Code's own words (seen on 2.1.304).
 */
const CLAUDE_STAND_IN = `
  const args = process.argv.slice(2);
  if (args[0] === '--version') { console.log('2.1.335 (Claude Code)'); process.exit(0); }
  const dir = process.env.CLAUDE_CONFIG_DIR;
  const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
  const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
  const known = path.join(dir, 'plugins', 'known_marketplaces.json');
  const installedFile = path.join(dir, 'plugins', 'installed_plugins.json');
  const settingsFile = path.join(dir, 'settings.json');
  const markets = read(known, {});
  const installed = read(installedFile, { version: 2, plugins: {} });
  const settings = read(settingsFile, {});
  const save = () => { write(known, markets); write(installedFile, installed); write(settingsFile, settings); };
  const [, sub, ...rest] = args;
  const json = args.includes('--json');
  const fail = (m) => { console.error(m); process.exit(1); };
  if (sub === 'marketplace') {
    const [verb, target] = rest;
    if (verb === 'list') { console.log(JSON.stringify(Object.entries(markets).map(([name, m]) => ({ name, source: m.source.source, path: m.source.path, repo: m.source.repo, installLocation: m.installLocation })))); process.exit(0); }
    if (verb === 'add') {
      const file = read(path.join(target, '.claude-plugin', 'marketplace.json'), null);
      if (!file) fail('Marketplace file not found');
      if (markets[file.name] && markets[file.name].source.path !== target) fail('Cannot add marketplace "' + file.name + '": its source doesn\\'t match its extraKnownMarketplaces entry in user or managed settings');
      markets[file.name] = { source: { source: 'directory', path: target }, installLocation: target };
      settings.extraKnownMarketplaces = { ...(settings.extraKnownMarketplaces || {}), [file.name]: { source: { source: 'directory', path: target } } };
      save(); process.exit(0);
    }
    if (verb === 'update') process.exit(markets[target] ? 0 : 1);
    if (verb === 'remove') {
      delete markets[target];
      for (const id of Object.keys(installed.plugins)) if (id.endsWith('@' + target)) { delete installed.plugins[id]; delete (settings.enabledPlugins || {})[id]; }
      if (settings.extraKnownMarketplaces) delete settings.extraKnownMarketplaces[target];
      save(); process.exit(0);
    }
  }
  const list = () => Object.entries(installed.plugins).map(([id, [e]]) => ({ id, version: e.version, scope: e.scope, enabled: (settings.enabledPlugins || {})[id] !== false, ...(e.readFromFolder ? { readFromFolder: e.readFromFolder } : {}) }));
  if (sub === 'list') { console.log(JSON.stringify(list())); process.exit(0); }
  if (sub === 'install') {
    const [id] = rest; const [name, market] = id.split('@');
    const m = markets[market]; if (!m) fail('Marketplace "' + market + '" not found');
    const catalog = read(path.join(m.installLocation, '.claude-plugin', 'marketplace.json'), { plugins: [] });
    const entry = catalog.plugins.find((p) => p.name === name); if (!entry) fail('Plugin "' + name + '" not found in marketplace "' + market + '"');
    const folder = path.join(m.installLocation, entry.source);
    const version = read(path.join(folder, '.claude-plugin', 'plugin.json'), {}).version;
    installed.plugins[id] = [{ scope: 'user', version, readFromFolder: m.source.source === 'directory' ? folder : undefined }];
    settings.enabledPlugins = { ...(settings.enabledPlugins || {}), [id]: true };
    save(); process.exit(0);
  }
  if (sub === 'uninstall') { const [id] = rest; delete installed.plugins[id]; if (settings.enabledPlugins) delete settings.enabledPlugins[id]; save(); process.exit(0); }
  if (sub === 'enable') { const [id] = rest; settings.enabledPlugins = { ...(settings.enabledPlugins || {}), [id]: true }; save(); process.exit(0); }
  if (sub === 'update') process.exit(0);
  fail('unknown: ' + args.join(' '));
`;

const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const withClaude = () => machine({ with: ['claude'], codex: false, cursor: false, copilot: false, scripts: { claude: CLAUDE_STAND_IN } });

/** Login's own settings entries, as an older login left them, beside someone's own hook and keys. */
function loginWroteHooks(m) {
  const file = path.join(m.home, '.claude', 'settings.json');
  const ours = (script, extra = {}) => ({ type: 'command', command: 'node', args: [path.join(m.home, '.agentmash', 'hooks', script), '--global'], timeout: 5, ...extra });
  const settings = {
    model: 'opus',
    permissions: { allow: ['Bash(npm test)'] },
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] },
        { matcher: 'Write|Edit', hooks: [ours('pre_tool_use.mjs')] },
      ],
      SessionStart: [{ hooks: [ours('session_start.mjs')] }],
      // observing's, which `observe on` put there and login leaves alone
      PostToolUse: [{ hooks: [ours('observe_spool.mjs', { async: true })] }],
    },
  };
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  return { file, before: fs.readFileSync(file, 'utf8') };
}

test("login installs the plugin from its own copy of our marketplace, and moves login's old hooks into it, the file copied first", async () => {
  const server = await startServer();
  const m = withClaude();
  try {
    const { file, before } = loginWroteHooks(m);
    const result = await run(['login', '--server', server.url, '--no-open'], m.env);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Claude Code\s+connected\s+the agentmash plugin \d+\.\d+\.\d+/);
    assert.match(result.stdout, /moved its hooks out of .*settings\.json into the plugin; the file as it was is kept as /);

    // Claude Code was asked, through its own commands, for exactly this
    const calls = m.calls().filter((c) => c.startsWith('claude '));
    const local = path.join(m.home, '.agentmash', 'claude', 'marketplace');
    assert.ok(calls.includes(`claude ${JSON.stringify(['plugin', 'marketplace', 'add', local])}`), calls.join('\n'));
    assert.ok(calls.includes(`claude ${JSON.stringify(['plugin', 'install', 'agentmash@agentmash', '--scope', 'user'])}`), calls.join('\n'));
    // the copy holds the plugin and the mod, and not the mod's tests
    assert.ok(fs.existsSync(path.join(local, '.claude-plugin', 'marketplace.json')));
    assert.ok(fs.existsSync(path.join(local, 'plugins', 'agentmash', 'hooks', 'mod', 'register.mjs')));
    assert.ok(!fs.existsSync(path.join(local, 'plugins', 'agentmash', 'hooks', 'mod', 'test')));

    // the settings: login's hook entries gone, observing's, theirs and every other key kept, and what Claude Code wrote kept too
    const after = json(file);
    assert.deepEqual(after.hooks.PreToolUse, [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }]);
    assert.equal(after.hooks.SessionStart, undefined);
    assert.equal(after.hooks.PostToolUse.length, 1, "observing's entry stays");
    assert.equal(after.model, 'opus');
    assert.deepEqual(after.permissions, { allow: ['Bash(npm test)'] });
    assert.equal(after.enabledPlugins['agentmash@agentmash'], true, 'what Claude Code wrote while installing is kept');
    // and the file as it was, byte for byte, beside it
    const backups = fs.readdirSync(path.dirname(file)).filter((f) => f.startsWith('settings.json.agentmash-backup-'));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(path.dirname(file), backups[0]), 'utf8'), before);

    assert.deepEqual(pluginForm(m.env), { plugin: 'plugin', version: json(path.join(local, 'plugins', 'agentmash', '.claude-plugin', 'plugin.json')).version });
  } finally {
    await server.close();
  }
});

test('login again finds the plugin in place, says so, and writes no second copy of the settings', async () => {
  const server = await startServer();
  const m = withClaude();
  try {
    loginWroteHooks(m);
    await run(['login', '--server', server.url, '--no-open'], m.env);
    const settings = fs.readFileSync(path.join(m.home, '.claude', 'settings.json'), 'utf8');
    const again = await run(['login', '--server', server.url, '--no-open'], m.env);
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /Claude Code\s+already connected\s+the agentmash plugin/);
    assert.equal(fs.readFileSync(path.join(m.home, '.claude', 'settings.json'), 'utf8'), settings);
    assert.equal(fs.readdirSync(path.join(m.home, '.claude')).filter((f) => f.includes('agentmash-backup')).length, 1);
    assert.ok(!m.calls().some((c) => c.includes('"install"') && m.calls().indexOf(c) > m.calls().findIndex((x) => x.includes('"install"'))), 'installed once');
  } finally {
    await server.close();
  }
});

test("doctor and status say Claude Code has agentmash as the plugin, and logout takes it out with our marketplace and nothing of the person's", async () => {
  const server = await startServer();
  const m = withClaude();
  try {
    const file = path.join(m.home, '.claude', 'settings.json');
    await run(['login', '--server', server.url, '--no-open'], m.env);
    const repo = path.join(m.home, 'app');
    fs.mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const doctor = await run(['doctor'], m.env, repo);
    assert.match(doctor.stdout, /hooks installed in Claude Code by the agentmash plugin/);
    const status = await run(['status'], m.env, repo);
    assert.match(status.stdout, /Claude Code runs agentmash as the agentmash plugin/);

    const out = await run(['logout'], m.env);
    assert.equal(out.code, 0, out.stderr);
    assert.ok(m.calls().includes(`claude ${JSON.stringify(['plugin', 'uninstall', 'agentmash@agentmash', '--scope', 'user'])}`));
    assert.ok(m.calls().includes(`claude ${JSON.stringify(['plugin', 'marketplace', 'remove', 'agentmash'])}`));
    assert.ok(!fs.existsSync(path.join(m.home, '.agentmash', 'claude')), 'the copy of the marketplace is gone');
    assert.deepEqual(pluginForm(m.env), { plugin: undefined });
    assert.equal(json(file).model, 'opus', 'their settings stay');
  } finally {
    await server.close();
  }
});

test('npx agentmash claude on a signed-in machine installs the plugin alone, checks each piece, and says what to type', async () => {
  const server = await startServer();
  const m = withClaude();
  try {
    await run(['login', '--server', server.url, '--no-open', '--tools', 'codex'], m.env);
    assert.deepEqual(pluginForm(m.env), { plugin: undefined }, 'login --tools codex left Claude Code alone');
    const out = await run(['claude'], m.env);
    assert.equal(out.code, 0, out.stderr);
    assert.match(out.stdout, /Claude Code\s+connected\s+the agentmash plugin/);
    assert.match(out.stdout, /signed in as bob, and http:\/\/127\.0\.0\.1:\d+ answers/);
    assert.match(out.stdout, /the agentmash plugin \d+\.\d+\.\d+ carries Claude Code's hooks, its commands and the pane/);
    assert.match(out.stdout, /is in Claude Code\. Start claude, and type \/mash to see your space\./);
    assert.equal(pluginForm(m.env).plugin, 'plugin');
    const gone = await run(['claude', 'uninstall'], m.env);
    assert.match(gone.stdout, /took agentmash out of Claude Code/);
    assert.deepEqual(pluginForm(m.env), { plugin: undefined });
    assert.ok(fs.existsSync(path.join(m.home, '.agentmash', 'user.json')), 'the sign-in stays for the other agents');
  } finally {
    await server.close();
  }
});

test('logout keeps our marketplace while the crew installed from it is still there', async () => {
  const server = await startServer();
  const m = withClaude();
  try {
    await run(['login', '--server', server.url, '--no-open'], m.env);
    // someone installed the crew from the marketplace login registered
    const installed = path.join(m.home, '.claude', 'plugins', 'installed_plugins.json');
    const record = json(installed);
    record.plugins['agentmash-crew@agentmash'] = [{ scope: 'user', version: '1.3.1' }];
    fs.writeFileSync(installed, JSON.stringify(record));
    const out = await run(['logout'], m.env);
    assert.equal(out.code, 0, out.stderr);
    assert.ok(m.calls().includes(`claude ${JSON.stringify(['plugin', 'uninstall', 'agentmash@agentmash', '--scope', 'user'])}`));
    assert.ok(!m.calls().some((c) => c.includes('"remove","agentmash"')), 'removing it would take the crew with it');
    assert.ok(fs.existsSync(path.join(m.home, '.agentmash', 'claude', 'marketplace')));
  } finally {
    await server.close();
  }
});

test("a marketplace named agentmash from elsewhere that does not list the plugin: login keeps the settings hooks and says why, and adds no second one", async () => {
  const server = await startServer();
  const m = withClaude();
  try {
    // agentmash-dev/agentmash-crew as it is today: named agentmash, the crew's plugins only
    const crew = tempDir('agentmash-crew-market-');
    fs.mkdirSync(path.join(crew, '.claude-plugin'));
    fs.writeFileSync(path.join(crew, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'agentmash', owner: { name: 'x' }, plugins: [{ name: 'agentmash-crew', source: './plugin' }] }));
    const known = path.join(m.home, '.claude', 'plugins', 'known_marketplaces.json');
    fs.mkdirSync(path.dirname(known), { recursive: true });
    fs.writeFileSync(known, JSON.stringify({ agentmash: { source: { source: 'github', repo: 'agentmash-dev/agentmash-crew' }, installLocation: crew } }));
    const result = await run(['login', '--server', server.url, '--no-open'], m.env);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Claude Code\s+connected/);
    assert.match(result.stdout, /Your marketplace named agentmash comes from agentmash-dev\/agentmash-crew and does not list the agentmash plugin yet/);
    assert.ok(!m.calls().some((c) => c.includes('"add"')), 'no second marketplace by the same name');
    const hooks = json(path.join(m.home, '.claude', 'settings.json')).hooks;
    assert.ok(hooks.PreToolUse.some((e) => JSON.stringify(e).includes('.agentmash')), 'the settings entries, as login always wrote them');
  } finally {
    await server.close();
  }
});

test("without Claude Code's command, login writes the settings entries as it always has, and they match the plugin's hooks.json event for event", async () => {
  const server = await startServer();
  const m = machine({ codex: false, cursor: false, copilot: false, with: [] });
  try {
    const result = await run(['login', '--server', server.url, '--no-open'], m.env);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Claude Code\s+connected/);
    const hooks = json(path.join(m.home, '.claude', 'settings.json')).hooks;
    // what Claude Code runs from each: event, matcher, script, timeout, async
    const shape = (table, scriptOf) =>
      Object.fromEntries(
        Object.entries(table).map(([event, groups]) => [
          event,
          groups.flatMap((g) => (g.hooks ?? []).map((h) => ({ matcher: g.matcher ?? null, script: scriptOf(h), timeout: h.timeout, async: h.async === true }))).filter((h) => h.script),
        ])
      );
    const fromSettings = shape(hooks, (h) => (h.args?.[0] && h.args[0].includes('.agentmash') ? path.basename(h.args[0]) : null));
    const fromPlugin = shape(PLUGIN_HOOKS, (h) => h.args[1]);
    assert.deepEqual(fromPlugin, fromSettings);
  } finally {
    await server.close();
  }
});

test('the settings move: only the entries named ours go, the file is copied first, and a file that is not JSON is left alone', () => {
  const ours = (e) => JSON.stringify(e).includes('.agentmash/hooks');
  const theirs = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  const mine = { hooks: [{ type: 'command', command: 'node', args: ['/h/.agentmash/hooks/stop.mjs', '--global'] }] };
  assert.deepEqual(withoutOurHooks({ a: 1, hooks: { Stop: [mine], PreToolUse: [theirs, mine] } }, ours), { settings: { a: 1, hooks: { PreToolUse: [theirs] } }, removed: 2 });
  assert.deepEqual(withoutOurHooks({ a: 1, hooks: { Stop: [mine] } }, ours), { settings: { a: 1 }, removed: 1 });
  assert.deepEqual(withoutOurHooks({ a: 1 }, ours), { settings: { a: 1 }, removed: 0 });

  const dir = tempDir('agentmash-settings-');
  const file = path.join(dir, 'settings.json');
  const text = `{\n  "theme": "dark",\n  "hooks": { "Stop": [${JSON.stringify(mine)}] }\n}\n`;
  fs.writeFileSync(file, text);
  const now = new Date('2026-12-03T15:00:00Z');
  const moved = moveHooksToPlugin(file, ours, { now });
  assert.deepEqual(moved, { removed: 1, backup: backupName(file, now) });
  assert.equal(fs.readFileSync(moved.backup, 'utf8'), text, 'the copy is the file as it was, byte for byte');
  assert.deepEqual(json(file), { theme: 'dark' });
  assert.deepEqual(moveHooksToPlugin(file, ours), { removed: 0, backup: null }, 'nothing more to move, nothing written');

  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(moveHooksToPlugin(file, ours), { removed: 0, invalid: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
  assert.equal(fs.readdirSync(dir).length, 2, 'no copy made of a file we did not change');
});
