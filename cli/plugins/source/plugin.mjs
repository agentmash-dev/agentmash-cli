// What every harness's agentmash package says about itself, written once.
// cli/plugins/build.mjs reads this and the commands beside it and writes each
// harness's package; nothing here names a harness. Strings may name a command
// as {{mash}}, which each harness's emitter fills with the way a person types
// it there ($mash in Codex, /agentmash:mash in Claude Code).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOKENS } from '../../theme/theme.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** #RRGGBB, upper case as the Codex manifest has always written it. */
const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

export const PLUGIN = {
  name: 'agentmash',
  // The package's own version. Codex names its plugin cache folder by this, so a
  // package release that kept an older one would leave every machine on the old
  // commands; taking it from cli/package.json means a release cannot forget it.
  version: JSON.parse(fs.readFileSync(path.join(CLI, 'package.json'), 'utf8')).version,
  displayName: 'agentmash',
  description: 'Multiplayer for AI agents: every agent on your team knows who else is touching which files, so they stop overwriting each other.',
  shortDescription: "See and steer your team's agents",
  longDescription:
    'agentmash tells every agent on a repo who else is touching what. These commands show your space, your teammates and their agents, and let you split work across subagents that claim their files before they start.',
  author: { name: 'agentmash', url: 'https://agentmash.dev' },
  developerName: 'agentmash',
  homepage: 'https://agentmash.dev',
  websiteURL: 'https://agentmash.dev',
  privacyPolicyURL: 'https://agentmash.dev/privacy',
  termsOfServiceURL: 'https://agentmash.dev/terms',
  license: 'MIT',
  category: 'Developer Tools',
  keywords: ['agentmash', 'team', 'multiplayer', 'collisions', 'subagents', 'orchestrate', 'claims'],
  // the brand blue of the terminal theme, so a package's colour in a harness's plugin list is the wordmark's
  brandColor: hex(TOKENS.blue),
  // the prompts a harness may offer beside the plugin, in the harness's own invocation form
  starterPrompts: [
    'Use {{mash}} to show who on my team is working on what right now',
    'Use {{orchestrate}} to add rate limiting to the API without touching files a teammate holds',
    'Use {{who}} to show who last changed src/api/auth.ts',
  ],
};

/**
 * How a harness starts our MCP server when its package carries one: the
 * published CLI's `mcp` command at this package's own version, so the server
 * always matches the commands that call it. `npx` is the one executable token
 * the Agent Plugins spec asks of a stdio command. A package that leaves the
 * server out relies on `npx agentmash login`, which registers it itself; the
 * Codex plugin does that, because Codex already trusts the server and hooks
 * login wrote (docs/codex/recon.md, "Final decisions").
 */
export const MCP_SERVER = { name: 'agentmash', command: 'npx', args: ['-y', `agentmash@${PLUGIN.version}`, 'mcp'] };

/**
 * The commands the model may invoke on its own. Every other command is for
 * the person to type.
 *
 * A command the model may pick puts its name and description into the agent's
 * context on every turn of every session, whether or not anyone uses it, and
 * Codex shortens or drops skills once their list outgrows its budget. These
 * four earn that place: `mash` and `who` answer questions people ask in their
 * own words ("who is on auth.ts?"), and `claim` and `release` are what an agent
 * should do before and after work in a shared file. The rest are deliberate
 * acts a person starts (an invite, a message to someone else's agent, a plan
 * that spawns subagents), so they cost nothing until typed.
 */
export const MODEL_INVOCABLE = new Set(['mash', 'who', 'claim', 'release']);

/**
 * Names from docs/codex/commands.md that no package ships yet, kept here so no
 * other command takes them.
 *
 * `handoff` needs its own design and a server route, and may carry only what
 * rooms already keep (files, branches, claims, tasks and their state), never
 * the session's context, prompts or transcript. `sync` has no backend for
 * syncing skills, and its chat half is the `chat` command.
 */
export const RESERVED = new Set(['handoff', 'sync']);
