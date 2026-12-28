// `agentmash codex`: what the installer writes, and that it takes out exactly that.
// Codex itself is a stand-in script here, which records the plugin commands it is
// given and edits config.toml the way Codex 0.169 was seen to.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from '../codex/cli.mjs';
import { AGENTS_BODY, AGENTS_END, AGENTS_START, APPROVED_TOOLS, PROMPT_MARK, promptText, skills, toolsBody, withBlock, withoutBlock } from '../codex/install.mjs';
import { tempDir } from './fixtures/tmp.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'agentmash.mjs');

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const cfg = path.join(process.env.CODEX_HOME, 'config.toml');
const a = process.argv.slice(2).join(' ');
const read = () => { try { return fs.readFileSync(cfg, 'utf8'); } catch { return ''; } };
const add = (block) => { const t = read(); if (!t.includes(block.split('\\n')[0])) fs.writeFileSync(cfg, (t ? t.replace(/\\n*$/, '\\n\\n') : '') + block + '\\n'); };
const cut = (head) => { const t = read(); const i = t.indexOf(head); if (i < 0) return; const j = t.indexOf('\\n[', i + 1); const k = t.indexOf('\\n#', i + 1); const end = [j, k].filter((n) => n > 0).sort((x, y) => x - y)[0] ?? t.length; fs.writeFileSync(cfg, (t.slice(0, i).replace(/\\n\\n$/, '\\n') + t.slice(end).replace(/^\\n/, '\\n')).replace(/\\n\\n\\n+/g, '\\n\\n')); };
if (a === '--version') console.log('codex-cli 9.9.9');
else if (a === 'features list') console.log('hooks   stable   true');
else if (a.startsWith('plugin marketplace add ')) add('[marketplaces.agentmash]\\nsource_type = "local"\\nsource = "' + process.argv[5] + '"');
else if (a === 'plugin add agentmash@agentmash') { add('[plugins."agentmash@agentmash"]\\nenabled = true'); const m = /source = "([^"]+)"/.exec(read())[1]; const v = JSON.parse(fs.readFileSync(path.join(m, 'plugins/agentmash/.codex-plugin/plugin.json'), 'utf8')).version; fs.mkdirSync(path.join(process.env.CODEX_HOME, 'plugins/cache/agentmash/agentmash', v), { recursive: true }); fs.writeFileSync(path.join(process.env.CODEX_HOME, 'plugins/cache/agentmash/agentmash', v, 'plugin'), v); }
else if (a === 'plugin remove agentmash@agentmash') cut('[plugins."agentmash@agentmash"]');
else if (a === 'plugin marketplace remove agentmash') cut('[marketplaces.agentmash]');
else process.exit(2);
`;

function sandbox({ config, agents } = {}) {
  const home = tempDir('am-codex-install-');
  const codexHome = path.join(home, '.codex');
  fs.mkdirSync(path.join(home, '.agentmash'), { recursive: true });
  fs.mkdirSync(path.join(home, 'work'));
  fs.mkdirSync(codexHome);
  if (config !== undefined) fs.writeFileSync(path.join(codexHome, 'config.toml'), config);
  if (agents !== undefined) fs.writeFileSync(path.join(codexHome, 'AGENTS.md'), agents);
  fs.writeFileSync(path.join(home, '.agentmash', 'user.json'), JSON.stringify({ url: 'http://127.0.0.1:9', token: 'amu_test', login: 'tester' }), { mode: 0o600 });
  const bin = path.join(home, 'codex');
  fs.writeFileSync(bin, FAKE_CODEX, { mode: 0o755 });
  const run = (...args) =>
    execFileSync(process.execPath, [CLI, 'codex', ...args], {
      cwd: path.join(home, 'work'),
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CODEX_HOME: codexHome, AGENTMASH_HOME: home, AGENTMASH_CODEX_BIN: bin, NO_COLOR: '1', AGENTMASH_TOOL_PATH: '' },
    });
  const tree = () =>
    Object.fromEntries(
      fs
        .readdirSync(codexHome, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => [path.relative(codexHome, path.join(e.parentPath ?? e.path, e.name)), fs.readFileSync(path.join(e.parentPath ?? e.path, e.name), 'utf8')])
        .sort()
    );
  return { home, codexHome, run, tree };
}

const CONFIG = '# mine\nmodel = "x"   # keep\n\n[mcp_servers.other]\ncommand = "node"\nargs = ["x.mjs"]\n';
const AGENTS = '# my rules\n\nBe brief.\n';

test('our flags are ours, and everything else goes to Codex in order', () => {
  assert.deepEqual(parse(['--no-anim', 'fix the test', '-m', 'gpt']), { action: 'run', flags: new Set(['--no-anim']), rest: ['fix the test', '-m', 'gpt'] });
  assert.deepEqual(parse(['-y', '--', '--yes', 'doctor']).rest, ['--yes', 'doctor']);
  assert.ok(parse(['--hold', 'x']).flags.has('--hold'));
  assert.equal(parse(['doctor']).action, 'doctor');
  assert.equal(parse(['uninstall', '--dry-run']).action, 'uninstall');
});

test('a marked block is added after a blank line, replaced in place, and removed without a trace', () => {
  const once = withBlock(AGENTS, AGENTS_START, AGENTS_END, AGENTS_BODY);
  assert.ok(once.startsWith(AGENTS + '\n' + AGENTS_START));
  assert.equal(withBlock(once, AGENTS_START, AGENTS_END, AGENTS_BODY), once);
  assert.equal(withoutBlock(once, AGENTS_START, AGENTS_END), AGENTS);
  assert.equal(withoutBlock(withBlock('', AGENTS_START, AGENTS_END, 'x'), AGENTS_START, AGENTS_END), '');
});

test('the tools approved are the claim and task ones, and never the two that reach another person', () => {
  assert.ok(!APPROVED_TOOLS.includes('invite_teammate'));
  assert.ok(!APPROVED_TOOLS.includes('ask_teammate'));
  assert.match(toolsBody(), /\[mcp_servers\.agentmash\.tools\.claim_work\]\napproval_mode = "approve"/);
});

test('every Must command is a skill, and each becomes a marked prompt', () => {
  const names = skills().map((s) => s.name);
  for (const name of ['mash', 'teammates', 'add-teammate', 'subagents', 'orchestrate', 'who', 'collisions', 'ask', 'scan', 'mash-help']) assert.ok(names.includes(name), name);
  for (const skill of skills()) {
    assert.ok(skill.description.length > 20, skill.name);
    assert.ok(promptText(skill).includes(PROMPT_MARK));
    assert.ok(promptText(skill).includes('$ARGUMENTS'));
  }
});

test('a dry run says what it would do and writes nothing', () => {
  const box = sandbox({ config: CONFIG, agents: AGENTS });
  const before = box.tree();
  const said = box.run('--dry-run');
  assert.match(said, /dry run/);
  assert.match(said, /We would install the agentmash plugin with its commands\./);
  assert.match(said, /Nothing was changed\./);
  assert.deepEqual(box.tree(), before);
  assert.ok(!fs.existsSync(path.join(box.home, '.agentmash', 'codex')));
});

test('install keeps what was there, a second run changes nothing, and uninstall gives back the same bytes', () => {
  const box = sandbox({ config: CONFIG, agents: AGENTS });
  fs.mkdirSync(path.join(box.codexHome, 'prompts'));
  fs.writeFileSync(path.join(box.codexHome, 'prompts', 'mash.md'), 'my own mash prompt\n');
  const before = box.tree();

  box.run('--yes', '--no-launch');
  const installed = box.tree();
  assert.ok(installed['config.toml'].startsWith(CONFIG), 'the person\'s config is kept as it was, ours comes after');
  assert.match(installed['config.toml'], /\[mcp_servers\.agentmash\]/);
  assert.match(installed['config.toml'], /\[plugins\."agentmash@agentmash"\]/);
  assert.match(installed['config.toml'], /\[mcp_servers\.agentmash\.tools\.task_create\]/);
  assert.ok(installed['AGENTS.md'].startsWith(AGENTS));
  assert.ok(installed['AGENTS.md'].includes(AGENTS_START));
  assert.equal(installed['config.toml.before-agentmash'], CONFIG);
  assert.equal(installed[path.join('prompts', 'mash.md')], 'my own mash prompt\n', 'a prompt of the person\'s own is not overwritten');
  assert.ok(installed[path.join('prompts', 'orchestrate.md')].includes(PROMPT_MARK));
  assert.ok(fs.existsSync(path.join(box.home, '.agentmash', 'codex', 'marketplace', '.agents', 'plugins', 'marketplace.json')));

  box.run('--yes', '--no-launch');
  assert.deepEqual(box.tree(), installed);

  box.run('uninstall');
  assert.deepEqual(box.tree(), before);
  assert.ok(!fs.existsSync(path.join(box.home, '.agentmash', 'codex')));
  assert.ok(fs.existsSync(path.join(box.home, '.agentmash', 'user.json')), 'the sign-in is kept');
});

test('a machine with no Codex config ends with none after uninstall', () => {
  const box = sandbox();
  box.run('--yes', '--no-launch');
  assert.ok(box.tree()['config.toml'].includes('[mcp_servers.agentmash]'));
  box.run('uninstall');
  assert.deepEqual(box.tree(), {});
});

test('without Codex the command explains how to get it and writes nothing', () => {
  const box = sandbox({ config: CONFIG });
  fs.rmSync(path.join(box.home, 'codex'));
  let out = '';
  try {
    box.run('--yes');
    assert.fail('should exit 1');
  } catch (err) {
    out = String(err.stdout);
    assert.equal(err.status, 1);
  }
  assert.match(out, /We could not find Codex CLI/);
  assert.deepEqual(box.tree(), { 'config.toml': CONFIG });
});
