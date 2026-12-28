// The GitHub Copilot plugin, written to cli/plugins/copilot/agentmash/ by cli/plugins/build.mjs, in the Agent
// Plugins layout, which the Copilot CLI and VS Code both read
// (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference and VS Code's
// docs/agents/reference/agent-plugin-reference.md). Both put a plugin's skills behind its name, as
// /agentmash:mash (VS Code's agent-skills-reference.md), and both honour disable-model-invocation, so one
// package serves both and its text is filled once.
//
// It carries the commands and the MCP server, and no hooks. The hooks stay where login has always put them,
// ~/.copilot/hooks/agentmash.json, which VS Code's agent and the Copilot CLI both read: VS Code keeps its plugins
// in an inventory of its own, apart from the Copilot CLI's ("The /plugin commands and the Agent Customizations
// editor currently use separate plugin inventories"), so hooks moved into a plugin the CLI installed would leave
// VS Code without them, and hooks in both places would run twice in the CLI. The MCP server can be in both: the
// Copilot CLI takes a plugin's server over a same-named one in ~/.copilot/mcp-config.json ("last wins"), and
// that file is where VS Code's Copilot reads it.

import { agentPluginEmitter } from '../build.mjs';
import { LAUNCHER_PATH, launcherText } from '../shim/package.mjs';

export const COPILOT_DIR = 'cli/plugins/copilot/agentmash';

/** The MCP server through the launcher: both clients fill ${PLUGIN_ROOT} in a stdio server's args. */
export const copilotPluginMcp = () => ({
  $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
  mcpServers: { agentmash: { type: 'stdio', command: 'node', args: [`\${PLUGIN_ROOT}/${LAUNCHER_PATH}`, 'mcp_server.mjs'] } },
});

export const copilot = agentPluginEmitter({
  id: 'copilot',
  dir: COPILOT_DIR,
  harness: {
    name: 'GitHub Copilot',
    invoke: '/agentmash:<name>',
    vars: {
      install: 'npx agentmash@latest login',
      howToInvoke: 'In GitHub Copilot the commands are skills of the agentmash plugin. Type `/agentmash:` and the name, for example `{{mash}}`.',
      // Copilot runs a subagent with its task tool (cli-hooks-reference lists `task` among the built-in tools); it
      // has none that lists them, so the subagents command's "if you have it" finds none and goes on without it
      spawnTool: 'task',
      listAgentsTool: 'list_agents',
      headlessRun: 'copilot -p "<task and files>" --allow-tool write',
    },
    userOnly: { frontmatter: { 'disable-model-invocation': true } },
  },
  // the MCP server goes in through the launcher, written below, not the core's npx entry
  mcp: false,
  extras: ({ plugin }, kit) => [
    [`${COPILOT_DIR}/mcp.json`, kit.json(copilotPluginMcp())],
    [`${COPILOT_DIR}/${LAUNCHER_PATH}`, launcherText(plugin.version, 'copilot')],
  ],
});
