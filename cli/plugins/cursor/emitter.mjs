// The Cursor plugin, written to cli/plugins/cursor/agentmash/ by cli/plugins/build.mjs.
//
// Cursor reads two formats (https://docs.grok.com/build/agents-window/plugins, where cursor.com/docs now
// redirects): the Agent Plugins layout, which carries only skills and mcp.json, and its own, a
// .cursor-plugin/plugin.json beside rules/, skills/, hooks/hooks.json and mcp.json. The check before an edit
// is a hook, so this is the second, written from the same core pieces as every other package (each command's
// skill, the plugin's identity) rather than through agentPluginEmitter.
//
// The package is the same folder whether `npx agentmash login` copies it into ~/.cursor/plugins/local/ or
// someone installs it from the Cursor Marketplace, so every hook and the MCP server start through the
// launcher (cli/plugins/shim/run.mjs): it runs login's scripts when they are on the machine and otherwise
// lets everything through. The hooks are the four login has always written to ~/.cursor/hooks.json
// (cursorHooks in cli/agents/cursor.mjs), so moving into the plugin changes where they live and nothing
// about what they do.

import { LAUNCHER_PATH, launcherText } from '../shim/package.mjs';

export const CURSOR_DIR = 'cli/plugins/cursor/agentmash';

/** The script login copies the Cursor adapter to (CURSOR_SCRIPT in cli/agents/cursor.mjs), run by every hook. */
const ADAPTER = 'cursor_hook.mjs';

/**
 * The brand mark, the face on the dark tile, drawn as text so the build can
 * compare it like every other generated file. The Marketplace asks for a logo
 * committed in the repository at a relative path.
 */
export const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="256" height="256">' +
  '<rect width="48" height="48" rx="13.71" fill="#0b0b0c"/>' +
  '<path d="M10.59 24.03 15.39 18.89 20.19 24.03M27.73 24.03 32.53 18.89 37.33 24.03M20.81 30.89H27.05" fill="none" stroke="#ffffff" stroke-width="2.13" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>\n';

/**
 * The hooks, in Cursor's format ({"version": 1, "hooks": {...}}). A plugin's
 * hooks run with the plugin's folder as their working directory
 * (https://docs.grok.com/build/agents-window/hooks), so the launcher is named
 * by a relative path, which reads the same on every OS. preToolUse is a
 * permission hook: Cursor blocks the edit on any output that is not its own
 * answer, so with no adapter on the machine the launcher answers an explicit
 * allow. Every command passes --global, as login's entries do: the double-run
 * guard in hooks/lib.mjs keys on it.
 */
export function cursorPluginHooks() {
  const run = (extra) => ['node', `./${LAUNCHER_PATH}`, ADAPTER, '--global', ...extra].join(' ');
  return {
    version: 1,
    hooks: {
      preToolUse: [{ command: run(['--neutral', 'cursor-permission']), matcher: 'Write', timeout: 5 }],
      afterFileEdit: [{ command: run(['--detach']), timeout: 5 }],
      beforeSubmitPrompt: [{ command: run(['--detach']), timeout: 5 }],
      sessionEnd: [{ command: run(['--detach']), timeout: 5 }],
    },
  };
}

/**
 * The MCP server through the launcher. Cursor expands ${CURSOR_PLUGIN_ROOT}
 * in mcp.json's args (and not the standard's ${PLUGIN_ROOT}), and starts a
 * server from wherever Cursor itself runs, so the path has to be whole.
 */
export const cursorPluginMcp = () => ({ mcpServers: { agentmash: { command: 'node', args: [`\${CURSOR_PLUGIN_ROOT}/${LAUNCHER_PATH}`, 'mcp_server.mjs'] } } });

/**
 * One short rule, always applied, so an agent knows what a refused edit from
 * agentmash means and what the claims are for. Everything else lives in the
 * commands, which cost nothing until typed.
 */
const RULE = `---
description: Working beside teammates' agents with agentmash
alwaysApply: true
---
Teammates' agents may be editing this repository at the same time, and agentmash tells you when.

- When an edit is refused with an agentmash warning, read it: it names who is in that file and what they did. Choose another file, or make the same edit again if the user wants to go ahead, and it goes through.
- Before a change that spans several files, call the agentmash \`claim_work\` tool with those paths, and \`release_claim\` when you are done.
- To answer who is working on what, use the agentmash MCP tools rather than guessing from git.
`;

/** The README the Marketplace asks for: what the plugin does and how it gets its sign-in, in the words the plugin already ships. */
function readme(plugin, commands, invoke, fill) {
  const lines = commands.map((c) => `- \`${invoke.replace('<name>', c.name)}\`: ${fill(c.description).split('. ')[0].replace(/\.$/, '')}.`);
  return `# ${plugin.displayName} for Cursor

${plugin.description}

${plugin.longDescription}

## Install

From the Cursor Marketplace, or in a terminal:

\`\`\`
npx agentmash@latest login
\`\`\`

\`login\` signs this machine in with GitHub and connects agentmash to every coding agent it finds, Cursor through this plugin. A plugin installed from the Marketplace works the same once the machine is signed in. Until then it lets every edit through, and its tools say that the machine is not signed in.

## What it adds

- A check before each edit: when a teammate's agent is in the same file, the first try is refused with what they did as the reason, and the same edit again goes through.
- Reports of the files your agent changes, so your teammates' agents see them too.
- The agentmash MCP server, which the commands below call.

## Commands

${lines.join('\n')}

How we handle your data: ${plugin.privacyPolicyURL}

License: ${plugin.license}.
`;
}

export const cursor = {
  id: 'cursor',
  harness: {
    name: 'Cursor',
    // Cursor lists every skill a person can run as /<skill-name> (https://docs.grok.com/build/agents-window/skills).
    invoke: '/<name>',
    vars: {
      install: 'npx agentmash@latest login',
      howToInvoke: 'In Cursor the commands are skills. Type `/` and the name, for example `{{mash}}`.',
      // the Task tool starts a subagent (https://docs.grok.com/build/agents-window/subagents); Cursor has no tool
      // that lists them, so the subagents command's "if you have it" finds none here and goes on without it
      spawnTool: 'Task',
      listAgentsTool: 'list_agents',
      // the Cursor CLI's non-interactive run, as `cursor-agent --help` (2026.11.22) has it
      headlessRun: 'cursor-agent -p "<task and files>"',
    },
    // only the commands in MODEL_INVOCABLE reach Cursor's skill list; the rest run when typed
    userOnly: { frontmatter: { 'disable-model-invocation': true } },
  },
  owns: [CURSOR_DIR],
  emit({ plugin, commands }, kit) {
    // Cursor's author is a name and an optional email, so the identity's url stays out of it
    const manifest = { ...kit.basics, author: { name: plugin.author.name }, repository: 'https://github.com/agentmash-dev/agentmash-cli', logo: 'assets/logo.svg' };
    return [
      [`${CURSOR_DIR}/.cursor-plugin/plugin.json`, kit.json(manifest)],
      ...kit.skills(`${CURSOR_DIR}/skills`),
      [`${CURSOR_DIR}/rules/agentmash.mdc`, RULE],
      [`${CURSOR_DIR}/hooks/hooks.json`, kit.json(cursorPluginHooks())],
      [`${CURSOR_DIR}/mcp.json`, kit.json(cursorPluginMcp())],
      [`${CURSOR_DIR}/${LAUNCHER_PATH}`, launcherText(plugin.version, 'cursor')],
      [`${CURSOR_DIR}/assets/logo.svg`, LOGO_SVG],
      [`${CURSOR_DIR}/README.md`, readme(plugin, commands, cursor.harness.invoke, kit.fill)],
    ];
  },
};
