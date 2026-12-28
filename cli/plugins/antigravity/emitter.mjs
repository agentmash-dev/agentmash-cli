// The Antigravity plugin, written to cli/plugins/antigravity/agentmash/ by cli/plugins/build.mjs.
//
// Antigravity (its app, IDE and the agy CLI) does not load a Gemini CLI
// extension; it converts one by hand with `agy plugin import gemini`, and
// warns about the files it does not read (commands/, hooks/hooks.json,
// GEMINI.md). So it gets a package in its own format
// (https://antigravity.google/docs/build-plugins): plugin.json with its
// $schema and nothing it does not know, skills/, mcp_config.json, hooks.json
// at the root with one named hook of ours, and rules/.
//
// Antigravity has no setting that keeps a skill from the model
// (https://antigravity.google/docs/skills documents `name` and `description`
// only) and no typed commands of another kind, so every command ships as a
// skill, which a person types as /<name>.
//
// The hooks are the two login has always registered with Antigravity
// (antigravityHooks in cli/agents/antigravity.mjs), and no PreToolUse, for the
// reasons given there: its hook before a tool can only allow, ask or refuse.
// A plugin's hooks run with the plugin's folder as their working directory,
// and the docs ask for a relative path there rather than ${PLUGIN_ROOT}.

import { LAUNCHER_PATH, launcherText } from '../shim/package.mjs';
import { LOGO_SVG } from '../cursor/emitter.mjs';

export const ANTIGRAVITY_DIR = 'cli/plugins/antigravity/agentmash';

/** The tools that change files, and the one that runs commands (https://antigravity.google/docs/hooks/, "Supported tools"). */
const CHANGES = '^(write_to_file|replace_file_content|multi_replace_file_content|run_command)$';

/** The hooks file: one hook named agentmash, in the shape each event takes (PostToolUse grouped by matcher, PreInvocation flat). */
export function antigravityPluginHooks() {
  const handler = (event) => ({
    type: 'command',
    command: ['node', `./${LAUNCHER_PATH}`, 'agent_hook.mjs', event, '--global', '--client', 'antigravity'].join(' '),
    timeout: 10,
  });
  return {
    agentmash: {
      enabled: true,
      PostToolUse: [{ matcher: CHANGES, hooks: [handler('post_edit')] }],
      PreInvocation: [handler('prompt')],
    },
  };
}

/** The MCP server through the launcher; Antigravity fills ${PLUGIN_ROOT} in a server's args. */
export const antigravityPluginMcp = () => ({ mcpServers: { agentmash: { command: 'node', args: [`\${PLUGIN_ROOT}/${LAUNCHER_PATH}`, 'mcp_server.mjs'] } } });

/** The one rule, always on (https://antigravity.google/docs/rules: a rule with no trigger is dropped). */
const RULE = `---
trigger: always_on
description: Working beside teammates' agents with agentmash
---
Teammates' agents may be editing this repository at the same time, and agentmash tells you who is working where at the start of each turn.

- Before a change that spans several files, call the agentmash \`claim_work\` tool with those paths, and \`release_claim\` when you are done.
- To answer who is working on what, use the agentmash MCP tools rather than guessing from git.
`;

export const antigravity = {
  id: 'antigravity',
  harness: {
    name: 'Antigravity',
    // every skill becomes a slash command (https://antigravity.google/docs/skills)
    invoke: '/<name>',
    vars: {
      install: 'npx agentmash@latest login',
      howToInvoke: 'In Antigravity the commands are skills. Type `/` and the name, for example `{{mash}}`.',
      // the docs name no subagent tool; these two are the names agy's own binary carries (agy, 2026-11, read with
      // `strings`), and the commands only use them when the agent has them
      spawnTool: 'invoke_subagent',
      listAgentsTool: 'manage_subagents',
      // agy's print mode, edits accepted and nothing else (`agy --help`)
      headlessRun: 'agy -p "<task and files>" --mode accept-edits',
    },
  },
  owns: [ANTIGRAVITY_DIR],
  emit({ plugin }, kit) {
    const manifest = {
      $schema: 'https://antigravity.google/schemas/v1/plugin.json',
      name: plugin.name,
      displayName: plugin.displayName,
      description: plugin.description,
      version: plugin.version,
      logo: 'assets/logo.svg',
      suggestedPrompts: plugin.starterPrompts.map(kit.fill),
      author: { name: plugin.author.name },
      homepage: plugin.homepage,
      repository: 'https://github.com/agentmash-dev/agentmash-cli',
      license: plugin.license,
      keywords: plugin.keywords,
    };
    return [
      [`${ANTIGRAVITY_DIR}/plugin.json`, kit.json(manifest)],
      ...kit.skills(`${ANTIGRAVITY_DIR}/skills`),
      [`${ANTIGRAVITY_DIR}/mcp_config.json`, kit.json(antigravityPluginMcp())],
      [`${ANTIGRAVITY_DIR}/hooks.json`, kit.json(antigravityPluginHooks())],
      [`${ANTIGRAVITY_DIR}/rules/agentmash.md`, RULE],
      [`${ANTIGRAVITY_DIR}/${LAUNCHER_PATH}`, launcherText(plugin.version, 'antigravity')],
      [`${ANTIGRAVITY_DIR}/assets/logo.svg`, LOGO_SVG],
      [
        `${ANTIGRAVITY_DIR}/README.md`,
        `# ${plugin.displayName} for Antigravity\n\n${plugin.description}\n\n${plugin.longDescription}\n\nInstall it with \`npx agentmash@latest login\`, which signs this machine in with GitHub and connects agentmash to every coding agent it finds. Until the machine is signed in, the plugin holds nothing up, and its tools say that the machine is not signed in.\n\nHow we handle your data: ${plugin.privacyPolicyURL}\n\nLicense: ${plugin.license}.\n`,
      ],
    ];
  },
};
