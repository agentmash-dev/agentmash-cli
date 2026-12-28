// What `agentmash codex` puts on a machine so Codex has agentmash, piece by
// piece: each piece knows how to say what it would do, do it, check itself,
// and take itself out again. Install, `--dry-run`, `doctor` and `uninstall`
// all walk the same list, so they cannot disagree about what "installed" means.
//
// Every write goes through writeFileSafely, which keeps the person's original
// once as `<file>.before-agentmash`. Nothing here rewrites a file it does not
// own: we add a marked block and later remove exactly that block.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BEFORE, writeFileSafely } from '../agent-kit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * The marketplace folder the package carries. cli/plugins/build.mjs writes it
 * from cli/plugins/source, the one source every harness's package comes from,
 * so a change to a command is made there and never in this folder.
 */
export const PACKED_MARKETPLACE = path.join(HERE, 'marketplace');
export const MARKETPLACE = 'agentmash';
export const PLUGIN = 'agentmash@agentmash';

/** Codex's home, as Codex resolves it. */
export const codexHome = (env = process.env) => env.CODEX_HOME || path.join(os.homedir(), '.codex');

/** Our own folder: ~/.agentmash, or under AGENTMASH_HOME as the hooks resolve it. */
export const agentmashDir = (env = process.env) => path.join(env.AGENTMASH_HOME || os.homedir(), '.agentmash');

/**
 * Where Codex is pointed for the marketplace. Not the package's own folder:
 * under `npx` that is a cache npm empties when it likes, and Codex reads the
 * marketplace root again on every start, so the path has to outlive the run.
 */
export const marketplaceDir = (env = process.env) => path.join(agentmashDir(env), 'codex', 'marketplace');

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function copyDir(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

/** Runs Codex and returns its output, or throws with Codex's own last line as the message. */
export function runCodex(codex, args, env = process.env) {
  try {
    return execFileSync(codex, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
  } catch (err) {
    const said = String(err.stderr || err.stdout || err.message).trim().split('\n').at(-1);
    throw new Error(said || 'Codex did not answer');
  }
}

// ---------------------------------------------------------------- marked blocks

/**
 * Adds or replaces the text between two marker lines, and gives back the new
 * content. The block goes at the end, after one blank line, and is replaced in
 * place on a second run, which is what makes the installer safe to run again.
 */
export function withBlock(text, start, end, body) {
  const block = `${start}\n${body.trimEnd()}\n${end}\n`;
  const without = withoutBlock(text ?? '', start, end);
  if (!without.trim()) return block;
  return `${without.replace(/\n*$/, '\n')}\n${block}`;
}

/**
 * Whether the block between the markers is exactly this body, wherever in the
 * file it stands: Codex appends its own tables after ours, so "ours is last"
 * is not something to test for.
 */
export function hasBlock(text, start, end, body) {
  return (text ?? '').includes(`${start}\n${body.trimEnd()}\n${end}\n`);
}

/** Takes the marked block out, with the blank line we put before it. */
export function withoutBlock(text, start, end) {
  const from = text.indexOf(start);
  if (from === -1) return text;
  const to = text.indexOf(end, from);
  if (to === -1) return text;
  const after = text.slice(to + end.length).replace(/^\n/, '');
  const before = text.slice(0, from).replace(/\n\n$/, '\n');
  return before + after;
}

/**
 * Writes `next` to `file`, or, when `next` is what the person had before we
 * ever touched the file, puts their own bytes back and removes our backup. A
 * file we created and emptied is removed, so nothing of ours is left behind.
 */
function settle(file, next, { created }) {
  const backup = `${file}${BEFORE}`;
  const original = read(backup);
  if (original !== null && original.trimEnd() === next.trimEnd()) {
    fs.writeFileSync(file, original);
    fs.rmSync(backup, { force: true });
    return;
  }
  if (!next.trim() && (created || original === null)) {
    fs.rmSync(file, { force: true });
    return;
  }
  writeFileSafely(file, next);
}

// ---------------------------------------------------------------- AGENTS.md

export const AGENTS_START = '<!-- agentmash:start (added by `agentmash codex`; `agentmash codex uninstall` removes this block) -->';
export const AGENTS_END = '<!-- agentmash:end -->';

/**
 * The instruction that makes the pre-edit check happen even where hooks do
 * not run (a Codex with hooks off or not yet approved in /hooks). The hook is
 * the precise layer; this is the one that cannot be switched off by accident.
 *
 * Severity follows presence. When the teammate is online, their agent's work
 * is live and they can answer in a minute, so stopping costs little and
 * overwriting costs a lot: we stop and suggest switching. When they are
 * offline, nobody can answer and the work may be hours old, so blocking would
 * stall the person at the keyboard for nobody's benefit: we warn and go on.
 */
export const AGENTS_BODY = `## agentmash

This machine uses agentmash, so other people's agents may be working in the same repository right now.

Before you edit a file, call the agentmash MCP tools \`has_anyone_touched\` with its path and \`list_claims\`, unless you already checked that path in this turn.

- Nobody else is on the file: edit it and say nothing.
- A teammate's agent touched it recently and is idle: edit it, and tell the user in one sentence what that agent changed.
- A teammate's agent is editing it right now or holds a claim on it, and the teammate is online: stop before editing. Tell the user who holds it and what they changed, and offer to work on a different file or to ask that agent to switch with \`$ask\`. Switching is the default.
- The same, and the teammate is offline: tell the user in one sentence, then go on if they do not object, and keep your change small.

When you move to a different file because a teammate holds the one you were asked for, call \`claim_work\` on the new file before you edit it, so their agent sees where you went and the two of you do not meet again.

If the agentmash tools cannot reach the server, say so once and carry on. Never stop work because agentmash is unreachable.

After a set of edits, say in one line what you changed and why, so the next agent that checks the file sees it.`;

// ---------------------------------------------------------------- tool approvals

/**
 * The write tools Codex may call without asking each time. They state intent
 * or update the team's tracker, and \`$orchestrate\` calls them many times in
 * a row: a question before each would stop a headless subagent outright
 * (Codex refuses the call when nobody can answer) and bury the plan on screen.
 *
 * invite_teammate and ask_teammate are left out on purpose. They reach another
 * person, so Codex's own "Allow?" stays in front of them as a second check
 * after the skill's confirmation.
 */
export const APPROVED_TOOLS = ['claim_work', 'release_claim', 'task_create', 'task_update', 'task_comment'];
export const TOOLS_START = '# agentmash: tools `agentmash codex` approved, so $orchestrate does not stop at each one';
export const TOOLS_END = '# agentmash: end of approved tools';
export const toolsBody = () => APPROVED_TOOLS.map((name) => `[mcp_servers.agentmash.tools.${name}]\napproval_mode = "approve"`).join('\n\n');

// ---------------------------------------------------------------- prompts

export const PROMPT_MARK = '<!-- agentmash: written by `agentmash codex`, removed by `agentmash codex uninstall` -->';

/** The commands, from the plugin's own skills: [{ name, description, body }]. */
export function skills(root = PACKED_MARKETPLACE) {
  const dir = path.join(root, 'plugins', 'agentmash', 'skills');
  return fs
    .readdirSync(dir)
    .sort()
    .map((name) => {
      const text = fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8');
      const [, front = '', body = ''] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text) ?? [];
      const description = /^description:\s*(.*)$/m.exec(front)?.[1] ?? '';
      return { name, description, body: body.trim() };
    });
}

/**
 * A custom prompt for a Codex old enough to read ~/.codex/prompts: the same
 * instructions as the skill, so the command is in its `/` menu. Codex 0.169
 * ignores the folder, which costs nothing.
 */
export const promptText = (skill) =>
  `---\ndescription: ${skill.description.split('. ')[0]}.\n---\n${PROMPT_MARK}\n\n${skill.body}\n\nThe user's arguments: $ARGUMENTS\n`;

/** Whether every file under `from` is under `to` with the same bytes: the copy Codex was given is the one this package carries. */
function sameTree(from, to) {
  try {
    return fs.readdirSync(from, { withFileTypes: true }).every((e) =>
      e.isDirectory() ? sameTree(path.join(from, e.name), path.join(to, e.name)) : fs.readFileSync(path.join(from, e.name)).equals(fs.readFileSync(path.join(to, e.name)))
    );
  } catch {
    return false;
  }
}

/** The plugin's version in a marketplace folder, or null when there is none. */
function pluginVersion(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'plugins', 'agentmash', '.codex-plugin', 'plugin.json'), 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the pieces

/**
 * Every piece of the Codex install, in the order they go in.
 *   say      one calm sentence for what the piece does, used by --dry-run ("We would …")
 *   did      the same in the past tense, said once the piece is in place
 *   ok       the sentence doctor says when the piece is in place
 *   check    null when the piece is in place, else one sentence on how to fix it
 *   apply    puts it in place; safe to run again
 *   remove   takes out exactly what apply added
 */
export function pieces({ codex, env = process.env, ctx }) {
  const home = codexHome(env);
  const config = path.join(home, 'config.toml');
  const agents = path.join(home, 'AGENTS.md');
  const prompts = path.join(home, 'prompts');
  const market = marketplaceDir(env);
  const created = (file) => !fs.existsSync(`${file}${BEFORE}`);

  return [
    {
      id: 'hooks-and-mcp',
      ok: 'The agentmash hooks and MCP server are registered with Codex.',
      say: 'We register the agentmash hooks and MCP server with Codex.',
      did: 'We registered the agentmash hooks and MCP server with Codex.',
      check: () => (ctx.codexConnected() ? null : 'The agentmash hooks or MCP server are not registered with Codex; run `npx agentmash codex` to add them.'),
      apply: () => ctx.connectCodex(),
      remove: () => ctx.disconnectCodex(),
    },
    {
      id: 'plugin',
      ok: 'The agentmash plugin is installed with its commands.',
      say: 'We install the agentmash plugin with its commands.',
      did: 'We installed the agentmash plugin with its commands.',
      check() {
        const text = read(config) ?? '';
        if (!text.includes(`[plugins."${PLUGIN}"]`)) return 'The agentmash plugin is not installed in Codex; run `npx agentmash codex` to install it.';
        if (!fs.existsSync(path.join(market, '.agents', 'plugins', 'marketplace.json'))) return 'The agentmash marketplace folder is missing; run `npx agentmash codex` to put it back.';
        // Codex runs the copy in its cache, named by version. After an upgrade of this package the cache still
        // holds the old commands until the plugin is added again, so the version there is part of "in place".
        const packed = pluginVersion(PACKED_MARKETPLACE);
        if (pluginVersion(market) !== packed || !sameTree(PACKED_MARKETPLACE, market) || !fs.existsSync(path.join(home, 'plugins', 'cache', MARKETPLACE, 'agentmash', packed))) {
          return 'The agentmash plugin in Codex is an older version; run `npx agentmash codex` to update it.';
        }
        return null;
      },
      apply() {
        copyDir(PACKED_MARKETPLACE, market);
        // no backup is taken here: the hooks-and-mcp piece ran first and wrote this config through
        // writeFileSafely, which kept the person's original if there was one. A copy made now would
        // be a copy of our own block.
        // an older version is taken out first: Codex keeps a cache folder per version and would go on using the old one
        if ((read(config) ?? '').includes(`[plugins."${PLUGIN}"]`)) runCodex(codex, ['plugin', 'remove', PLUGIN], env);
        fs.rmSync(path.join(home, 'plugins', 'cache', MARKETPLACE), { recursive: true, force: true });
        runCodex(codex, ['plugin', 'marketplace', 'add', market], env);
        runCodex(codex, ['plugin', 'add', PLUGIN], env);
      },
      remove() {
        const text = read(config) ?? '';
        if (text.includes(`[plugins."${PLUGIN}"]`)) runCodex(codex, ['plugin', 'remove', PLUGIN], env);
        if ((read(config) ?? '').includes(`[marketplaces.${MARKETPLACE}]`)) runCodex(codex, ['plugin', 'marketplace', 'remove', MARKETPLACE], env);
        // Codex leaves the plugin's empty cache folder behind, and the marketplace copy is ours: both go
        fs.rmSync(path.join(home, 'plugins', 'cache', MARKETPLACE), { recursive: true, force: true });
        // and the folders above it, when ours was all they held (rmdir refuses a folder with anything in it)
        for (const dir of [path.join(home, 'plugins', 'cache'), path.join(home, 'plugins')]) {
          try {
            fs.rmdirSync(dir);
          } catch {
            break;
          }
        }
        fs.rmSync(path.join(agentmashDir(env), 'codex'), { recursive: true, force: true });
      },
    },
    {
      id: 'approvals',
      ok: 'The claim and task tools are approved, so a plan runs without stopping.',
      say: 'We approve the claim and task tools, so a plan runs without stopping.',
      did: 'We approved the claim and task tools, so a plan runs without stopping.',
      check: () => (hasBlock(read(config), TOOLS_START, TOOLS_END, toolsBody()) ? null : 'The agentmash claim and task tools are not approved in Codex, so `$orchestrate` will ask before each one; run `npx agentmash codex` to approve them.'),
      apply: () => writeFileSafely(config, withBlock(read(config), TOOLS_START, TOOLS_END, toolsBody()), { mode: 0o600 }),
      remove() {
        const text = read(config);
        if (text?.includes(TOOLS_START)) writeFileSafely(config, withoutBlock(text, TOOLS_START, TOOLS_END), { mode: 0o600 });
      },
    },
    {
      id: 'prompts',
      ok: 'The commands are written as prompts too, for older Codex versions.',
      say: 'We write the commands as prompts too, for older Codex versions.',
      did: 'We wrote the commands as prompts too, for older Codex versions.',
      check() {
        // a prompt of the person's own under one of our names is theirs to keep, and is not counted as missing
        const missing = skills().filter((s) => {
          const there = read(path.join(prompts, `${s.name}.md`));
          return there === null || (there.includes(PROMPT_MARK) && there !== promptText(s));
        });
        return missing.length ? 'Some agentmash prompts are missing from the Codex prompts folder; run `npx agentmash codex` to write them.' : null;
      },
      apply() {
        fs.mkdirSync(prompts, { recursive: true });
        for (const skill of skills()) {
          const file = path.join(prompts, `${skill.name}.md`);
          const there = read(file);
          // a prompt of the person's own with one of our names stays theirs
          if (there !== null && !there.includes(PROMPT_MARK)) continue;
          fs.writeFileSync(file, promptText(skill));
        }
      },
      remove() {
        for (const skill of skills()) {
          const file = path.join(prompts, `${skill.name}.md`);
          if ((read(file) ?? '').includes(PROMPT_MARK)) fs.rmSync(file);
        }
        try {
          fs.rmdirSync(prompts);
        } catch {
          // the person's own prompts are still in it
        }
      },
    },
    {
      id: 'agents-md',
      ok: 'The agentmash block is in your global AGENTS.md.',
      say: 'We add our block to your global AGENTS.md, so Codex checks a file before it edits.',
      did: 'We added our block to your global AGENTS.md, so Codex checks a file before it edits.',
      // in place only when it is this version's block: an older one is replaced on the next run, which is how the wording upgrades
      check() {
        const text = read(agents) ?? '';
        if (!text.includes(AGENTS_START)) return 'The agentmash block is missing from the global AGENTS.md; run `npx agentmash codex` to add it.';
        return hasBlock(text, AGENTS_START, AGENTS_END, AGENTS_BODY) ? null : 'The agentmash block in the global AGENTS.md is an older one; run `npx agentmash codex` to update it.';
      },
      apply: () => writeFileSafely(agents, withBlock(read(agents), AGENTS_START, AGENTS_END, AGENTS_BODY)),
      remove() {
        const text = read(agents);
        if (text?.includes(AGENTS_START)) settle(agents, withoutBlock(text, AGENTS_START, AGENTS_END), { created: created(agents) });
      },
    },
  ];
}

/**
 * After every piece is out: when what is left of config.toml is what the
 * person had before us, their own bytes go back and our backup goes away.
 */
export function restoreConfig(env = process.env) {
  const config = path.join(codexHome(env), 'config.toml');
  const backup = `${config}${BEFORE}`;
  const text = read(config);
  const original = read(backup);
  // a config that changed for other reasons since (Codex and its desktop app write to it too) is left as it is, backup and all
  // a config we created, with nothing left in it, goes: the person had none before us
  if (text !== null && original === null && !text.trim()) {
    fs.rmSync(config);
    return;
  }
  if (text === null || original === null || original.trimEnd() !== text.trimEnd()) return;
  fs.writeFileSync(config, original);
  fs.rmSync(backup, { force: true });
}

/** Whether the hooks feature is on in this Codex: true, false, or null when this Codex has no such flag. */
export function hooksFeature(codex, env = process.env) {
  try {
    const line = runCodex(codex, ['features', 'list'], env)
      .split('\n')
      .find((l) => /^(codex_)?hooks\s/.test(l));
    if (!line) return null;
    return { name: line.split(/\s+/)[0], on: /\strue\s*$/.test(line) };
  } catch {
    return null;
  }
}
