#!/usr/bin/env node
// Every harness's agentmash package, generated from one source.
//
//   node cli/plugins/build.mjs                write every package (npm run build:plugins -w cli)
//   node cli/plugins/build.mjs --check        write nothing; list what differs and exit 1 if anything does
//   node cli/plugins/build.mjs --only codex   one harness
//
// The source is cli/plugins/source/:
//   plugin.mjs                  what the plugin says about itself, which commands the model may invoke on its
//                               own, and the command names kept back
//   commands/<name>/SKILL.md    each command once, as an Agent Skill, naming no harness
//   OUTPUT.md                   how every answer looks, for the people who write commands and renderers; not shipped
//
// A command names another command as {{ask}} and a harness's own words as {{install}}, {{harness}} and the
// like. Each harness fills them from its fragment, so the text of a command is written once and never forked
// per harness. A placeholder no fragment can fill stops the build.
//
// The output is committed, not built at publish time. Codex reads the repository's root marketplace straight
// from GitHub, and `npx agentmash codex` copies cli/codex/marketplace out of the published package, so neither
// path ever runs a build. cli/test/plugins-build.test.mjs fails when what is committed differs from what this
// writes, so a generated file edited by hand, or a release that bumped the version without a build, cannot
// reach main.
//
// LAYERS
//
// The build has three layers, so a harness adds only what is its own:
//
//   core              the harness-neutral pieces: each command, the plugin's identity (basics), and the entry
//                     that starts our MCP server (MCP_SERVER in plugin.mjs)
//   Agent Plugins     agentPluginEmitter() writes a package in the Agent Plugins layout (spec 1.0.0,
//                     https://agent-plugins.org): a root plugin.json, skills/<name>/SKILL.md and, when asked,
//                     mcp.json. Codex, Cursor, the Copilot CLI and VS Code read that layout, so a harness that
//                     reads it needs only its fragment and its extensions (hooks, client settings) under its
//                     reverse-domain key
//   harness emitters  a harness with a format of its own (Claude Code's .claude-plugin/, Gemini's
//                     gemini-extension.json, Antigravity's plugin.json, OpenCode's JS plugin) writes it from the
//                     same core pieces
//
// There is no single package every Agent Plugins client shares: the skills name commands the way a person
// types them ($mash in Codex, /mash in Cursor) and name each client's own subagent tools, so the text is
// filled once per client and each client gets its own copy of the layout.
//
// EMITTERS
//
// An emitter turns the source into one harness's package. It is a plain object:
//
//   id        the name --only takes ('codex')
//   harness   the manifest fragment: everything that differs in this harness, and nothing else
//     name      the harness in prose ('Codex'); a command says {{harness}}
//     invoke    how a person types a command here, with <name> for the command ('$<name>', '/agentmash:<name>')
//     vars      the harness's own words a command may name ({ install: 'npx agentmash@latest codex', ... });
//               a var may itself name commands
//     userOnly  how this harness keeps a command from the model, applied to every command not in
//               MODEL_INVOCABLE: { frontmatter: { key: value } } adds lines to SKILL.md's frontmatter,
//               { files: { 'relative/path': text } } puts files beside it; either, both, or neither when the
//               harness has no such setting
//   owns      folders, relative to the repository root, that hold nothing but this emitter's output: a file
//             there that the emitter no longer writes is removed on a build and reported by --check
//   emit(source, kit) -> [[path relative to the repository root, text], ...]
//             source is { plugin, commands, modelInvocable, mcpServer }, each command { name, description,
//             modelInvocable, text }. kit is bound to this emitter's harness:
//               skill(command)   -> [[path inside the skill folder, text], ...]
//               skills(dir)      -> every command's skill folder under dir, as [[path, text], ...]
//               fill(text)       -> text with every placeholder filled
//               json(value)      -> manifest JSON
//               basics           the identity every manifest starts from (name, version, description, ...)
//               agentPlugin({ dir, extensions, mcp }) -> the Agent Plugins package under dir
//
// agentPluginEmitter({ id, dir, harness, extensions, mcp }) builds a whole emitter for a harness that reads
// the Agent Plugins layout. The Codex emitter below is the reference for a harness with its own format; it
// keeps the .codex-plugin layout Codex has always been given (the recon note says why it has not moved). A new
// harness puts its emitter in its own folder (cli/plugins/<harness>/emitter.mjs), imports it here and adds it
// to EMITTERS: one line each, so parts that add harnesses at the same time do not edit the same lines.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MCP_SERVER, MODEL_INVOCABLE, PLUGIN, RESERVED } from './source/plugin.mjs';
import { claudeCode } from './claude-code/emitter.mjs';
import { cursor } from './cursor/emitter.mjs';
import { gemini } from './gemini/emitter.mjs';
import { antigravity } from './antigravity/emitter.mjs';
import { copilot } from './copilot/emitter.mjs';
import { mcpApp } from './mcp-app/emitter.mjs';
import { opencode } from './opencode/emitter.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.join(HERE, '..', '..');
export const SOURCE = path.join(HERE, 'source');

// ---------------------------------------------------------------- the source

/** A SKILL.md split into its frontmatter (raw, between the --- lines) and its body. */
export function splitSkill(text) {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) return null;
  return { front: m[1], body: m[2] };
}

const field = (front, key) => new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(front)?.[1]?.trim() ?? '';

/**
 * Every command in the source, by name. Throws on a command a harness could
 * not load (no frontmatter, a name that is not its folder's, no description)
 * and on one that takes a reserved name, since every package would ship it.
 */
export function loadCommands(dir = path.join(SOURCE, 'commands')) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
    .map((name) => {
      const file = path.join(dir, name, 'SKILL.md');
      const text = fs.readFileSync(file, 'utf8');
      const parts = splitSkill(text);
      if (!parts) throw new Error(`${file} has no frontmatter between --- lines`);
      if (field(parts.front, 'name') !== name) throw new Error(`${file} says name: ${field(parts.front, 'name')}, and its folder is ${name}`);
      const description = field(parts.front, 'description');
      if (!description) throw new Error(`${file} has no description, which is all a harness shows before the command runs`);
      if (RESERVED.has(name)) throw new Error(`${name} is a reserved name (RESERVED in cli/plugins/source/plugin.mjs says why)`);
      return { name, description, modelInvocable: MODEL_INVOCABLE.has(name), text };
    });
}

export function loadSource(commandsDir) {
  const commands = loadCommands(commandsDir);
  const names = new Set(commands.map((c) => c.name));
  // a model-invocable command that is not there would be a silent no-op in every harness
  for (const name of MODEL_INVOCABLE) if (!names.has(name)) throw new Error(`MODEL_INVOCABLE names ${name}, and there is no such command`);
  return { plugin: PLUGIN, commands, modelInvocable: MODEL_INVOCABLE, mcpServer: MCP_SERVER };
}

// ---------------------------------------------------------------- filling a command for a harness

/**
 * Fills every {{key}} in `text`: a command's name with the way a person types
 * it in this harness, `harness` with the harness's name, any other key from
 * the fragment's vars. A var may name commands, and is filled the same way,
 * one level deep. Throws on a key nothing fills, so a typo cannot ship as
 * literal braces.
 */
export function fill(text, harness, commandNames, depth = 0) {
  return text.replace(/\{\{([A-Za-z][\w-]*)\}\}/g, (_, key) => {
    if (commandNames.has(key)) return harness.invoke.replace('<name>', key);
    if (key === 'harness') return harness.name;
    if (depth === 0 && Object.hasOwn(harness.vars ?? {}, key)) return fill(harness.vars[key], harness, commandNames, 1);
    throw new Error(`{{${key}}} is not a command and not a var of the ${harness.name} fragment`);
  });
}

/**
 * One command as this harness's skill folder: SKILL.md filled for the
 * harness, and for a user-only command whatever the harness uses to keep it
 * from the model.
 */
export function renderSkill(command, harness, commandNames) {
  let text = fill(command.text, harness, commandNames);
  const extra = [];
  if (!command.modelInvocable && harness.userOnly) {
    const lines = Object.entries(harness.userOnly.frontmatter ?? {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
    if (lines.length) {
      const { front, body } = splitSkill(text);
      text = `---\n${front}\n${lines.join('\n')}\n---\n${body}`;
    }
    for (const [file, content] of Object.entries(harness.userOnly.files ?? {})) extra.push([file, content]);
  }
  return [['SKILL.md', text], ...extra];
}

// ---------------------------------------------------------------- JSON as people write it

const WIDTH = 140;

function flat(v) {
  if (Array.isArray(v)) return `[${v.map(flat).join(', ')}]`;
  if (v && typeof v === 'object') {
    const entries = Object.entries(v);
    return entries.length ? `{ ${entries.map(([k, x]) => `${JSON.stringify(k)}: ${flat(x)}`).join(', ')} }` : '{}';
  }
  return JSON.stringify(v);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Whether a value holds a list of objects anywhere: such a list, and everything around it, is one entry per line. */
function holdsObjectList(v) {
  if (Array.isArray(v)) return v.some((x) => isObject(x) || holdsObjectList(x));
  return isObject(v) && Object.values(v).some(holdsObjectList);
}

function pretty(v, indent, used) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  const one = flat(v);
  if (one.length <= 2 || (!holdsObjectList(v) && used + one.length <= WIDTH)) return one;
  const inner = `${indent}  `;
  if (Array.isArray(v)) return `[\n${v.map((x) => inner + pretty(x, inner, inner.length + 1)).join(',\n')}\n${indent}]`;
  const rows = Object.entries(v).map(([k, x]) => {
    const head = `${inner}${JSON.stringify(k)}: `;
    return head + pretty(x, inner, head.length + 1);
  });
  return `{\n${rows.join(',\n')}\n${indent}}`;
}

/**
 * JSON the way the hand-written manifests had it: the file itself, anything
 * longer than a line, and any list of objects, one entry per line; a short
 * object or list on one line. A generated manifest that reads like the old one
 * keeps the first build's diff empty and later diffs small.
 */
export const json = (value) => `${pretty(value, '', WIDTH)}\n`;

// ---------------------------------------------------------------- core pieces every package starts from

/** The plugin's identity, in the order every manifest we write lists it. */
export const basics = (plugin) => ({
  name: plugin.name,
  version: plugin.version,
  description: plugin.description,
  author: plugin.author,
  homepage: plugin.homepage,
  license: plugin.license,
  keywords: plugin.keywords,
});

// ---------------------------------------------------------------- the Agent Plugins layout

export const AGENT_PLUGINS = {
  plugin: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
  mcp: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
};

/**
 * A package in the Agent Plugins layout under `dir`: plugin.json with the
 * spec's $schema, the identity and `extensions` (client settings keyed by
 * reverse domain, such as `com.openai`), every command as skills/<name>/, and
 * mcp.json when `mcp` is true. The spec keeps the manifest closed to anything
 * else, so a client's own fields go in `extensions` or in a top-level folder
 * named for its namespace, which an emitter adds itself.
 */
export function agentPlugin(source, kit, { dir, extensions, mcp = false }) {
  const manifest = { $schema: AGENT_PLUGINS.plugin, ...kit.basics };
  if (extensions && Object.keys(extensions).length) manifest.extensions = extensions;
  const files = [[`${dir}/plugin.json`, kit.json(manifest)], ...kit.skills(`${dir}/skills`)];
  if (mcp) {
    const { name, ...server } = source.mcpServer;
    files.push([`${dir}/mcp.json`, kit.json({ $schema: AGENT_PLUGINS.mcp, mcpServers: { [name]: { type: 'stdio', ...server } } })]);
  }
  return files;
}

/**
 * A whole emitter for a harness that reads the Agent Plugins layout: its
 * fragment, the folder it owns, its extensions, and whether its package starts
 * our MCP server. `extras(source, kit)` may add files of the harness's own,
 * such as hooks under its namespace folder.
 */
export function agentPluginEmitter({ id, dir, harness, extensions, mcp = false, extras }) {
  return {
    id,
    harness,
    owns: [dir],
    emit: (source, kit) => [...kit.agentPlugin({ dir, extensions, mcp }), ...(extras ? extras(source, kit) : [])],
  };
}

// ---------------------------------------------------------------- the Codex emitter

const CODEX_MARKET = 'cli/codex/marketplace';

export const codex = {
  id: 'codex',
  harness: {
    name: 'Codex',
    // Codex runs a plugin's skill as $agentmash:mash and completes $mash to it on Enter (docs/codex/recon.md,
    // "TUI check"), so the short form is the one people type and the one we print.
    invoke: '$<name>',
    vars: {
      install: 'npx agentmash@latest codex',
      howToInvoke: 'In this version of Codex the commands are skills. Type `$` and the name, and press Enter to complete it, for example `{{mash}}`.',
      // Codex's native subagent tools, and its headless run for a Codex without them
      spawnTool: 'spawn_agent',
      listAgentsTool: 'list_agents',
      headlessRun: 'codex exec --sandbox workspace-write "<task and files>"',
    },
    // Codex reads agents/openai.yaml beside a skill; with implicit invocation off, the skill leaves the
    // model-visible skills list (checked with `codex debug prompt-input` on 0.173), and the skills docs say `$name` still runs it.
    // Why only four commands stay model-invocable is said beside MODEL_INVOCABLE in cli/plugins/source/plugin.mjs.
    userOnly: {
      files: {
        'agents/openai.yaml':
          '# A person types this command. Codex does not offer it to the model on its own, which keeps its\n' +
          '# description out of every turn.\npolicy:\n  allow_implicit_invocation: false\n',
      },
    },
  },
  owns: [CODEX_MARKET],
  emit({ plugin }, kit) {
    const dir = `plugins/${plugin.name}`;
    const marketplace = (where) =>
      kit.json({
        name: plugin.name,
        interface: { displayName: plugin.displayName },
        plugins: [
          {
            name: plugin.name,
            source: { source: 'local', path: where },
            policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
            category: plugin.category,
          },
        ],
      });
    const manifest = kit.json({
      ...kit.basics,
      skills: './skills/',
      interface: {
        displayName: plugin.displayName,
        shortDescription: plugin.shortDescription,
        longDescription: plugin.longDescription,
        developerName: plugin.developerName,
        category: plugin.category,
        capabilities: ['Read', 'Write'],
        websiteURL: plugin.websiteURL,
        privacyPolicyURL: plugin.privacyPolicyURL,
        termsOfServiceURL: plugin.termsOfServiceURL,
        defaultPrompt: plugin.starterPrompts.map(kit.fill),
        brandColor: plugin.brandColor,
      },
    });
    return [
      // the marketplace `agentmash codex` copies to ~/.agentmash/codex/marketplace and hands to Codex
      [`${CODEX_MARKET}/.agents/plugins/marketplace.json`, marketplace(`./${dir}`)],
      // the same plugin for `codex plugin marketplace add agentmash-dev/agentmash`, which reads the repository root
      ['.agents/plugins/marketplace.json', marketplace(`./${CODEX_MARKET}/${dir}`)],
      [`${CODEX_MARKET}/${dir}/.codex-plugin/plugin.json`, manifest],
      ...kit.skills(`${CODEX_MARKET}/${dir}/skills`),
    ];
  },
};

/** Every harness the build writes. Add one with its import above and one entry here. */
export const EMITTERS = [codex, claudeCode, cursor, gemini, antigravity, copilot, opencode, mcpApp];

// ---------------------------------------------------------------- the build

/** Every file each emitter writes, by repository-relative path, and the folders they own. */
export function generate(emitters = EMITTERS, source = loadSource()) {
  const names = new Set(source.commands.map((c) => c.name));
  const files = new Map();
  const owns = [];
  for (const emitter of emitters) {
    const { harness } = emitter;
    for (const key of Object.keys(harness.vars ?? {})) {
      if (names.has(key) || key === 'harness') throw new Error(`the ${harness.name} fragment has a var named ${key}, which is a command or a built-in`);
    }
    const kit = {
      fill: (text) => fill(text, harness, names),
      skill: (command) => renderSkill(command, harness, names),
      skills: (dir) => source.commands.flatMap((c) => renderSkill(c, harness, names).map(([file, text]) => [`${dir}/${c.name}/${file}`, text])),
      json,
      basics: basics(source.plugin),
    };
    kit.agentPlugin = (options) => agentPlugin(source, kit, options);
    for (const [file, text] of emitter.emit(source, kit)) {
      if (files.has(file)) throw new Error(`${file} is written twice (the second time by ${emitter.id})`);
      files.set(file, text);
    }
    owns.push(...emitter.owns);
  }
  return { files, owns };
}

function walk(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  } catch {
    return [];
  }
}

const rel = (file, repo) => path.relative(repo, file).split(path.sep).join('/');

/** What differs between the build and the repository: files missing or different, and files no emitter writes any more. */
export function compare({ files, owns }, repo = REPO) {
  const changed = [];
  for (const [file, text] of files) {
    let there = null;
    try {
      there = fs.readFileSync(path.join(repo, file), 'utf8');
    } catch {
      // missing: listed as changed
    }
    if (there !== text) changed.push(file);
  }
  const stale = owns.flatMap((dir) => walk(path.join(repo, dir)).map((f) => rel(f, repo))).filter((f) => !files.has(f));
  return { changed, stale };
}

/** Writes what differs and removes what is stale, with the folders it leaves empty. */
export function write(built, repo = REPO) {
  const { changed, stale } = compare(built, repo);
  for (const file of changed) {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), built.files.get(file));
  }
  for (const file of stale) {
    fs.rmSync(path.join(repo, file));
    for (let dir = path.dirname(path.join(repo, file)); built.owns.some((o) => dir.startsWith(path.join(repo, o) + path.sep)); dir = path.dirname(dir)) {
      try {
        fs.rmdirSync(dir);
      } catch {
        break;
      }
    }
  }
  return { changed, stale };
}

export const FIX = 'Run `npm run build:plugins -w cli` and commit the result: these files are generated from cli/plugins/source and are never edited by hand.';

function main(argv) {
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  const emitters = only ? EMITTERS.filter((e) => e.id === only) : EMITTERS;
  if (only && emitters.length === 0) {
    console.error(`There is no emitter named ${only}; the build knows ${EMITTERS.map((e) => e.id).join(', ')}.`);
    return 2;
  }
  const built = generate(emitters);
  if (argv.includes('--check')) {
    const { changed, stale } = compare(built);
    if (!changed.length && !stale.length) {
      console.log(`The committed packages match the source (${built.files.size} files).`);
      return 0;
    }
    for (const f of changed) console.log(`  ${fs.existsSync(path.join(REPO, f)) ? 'differs' : 'missing'}  ${f}`);
    for (const f of stale) console.log(`  stale    ${f}`);
    console.log(FIX);
    return 1;
  }
  const { changed, stale } = write(built);
  console.log(
    changed.length || stale.length
      ? `We wrote ${changed.length} and removed ${stale.length} of ${built.files.size} generated files.`
      : `Every generated file already matched the source (${built.files.size} files).`
  );
  return 0;
}

// run as a script, not imported by a test or an emitter; Windows spells a drive letter either way
const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && same(fileURLToPath(import.meta.url), path.resolve(process.argv[1]))) process.exitCode = main(process.argv.slice(2));
