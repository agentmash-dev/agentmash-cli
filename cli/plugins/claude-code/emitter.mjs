// The Claude Code emitter: the agentmash plugin for Claude Code, its
// marketplace, and the two marketplace files Damir or Alim copy into our
// public repositories. cli/plugins/build.mjs runs it with the rest.
//
// Claude Code has a plugin format of its own (.claude-plugin/plugin.json,
// skills/, hooks/hooks.json, .mcp.json), so this writes it from the core pieces
// rather than through agentPluginEmitter.
//
//   cli/plugins/claude-code/marketplace/                      the marketplace `agentmash login` registers
//     .claude-plugin/marketplace.json                         from a copy inside the npm package
//     plugins/agentmash/                                      the plugin
//       .claude-plugin/plugin.json                            generated
//       skills/<name>/SKILL.md                                generated from cli/plugins/source
//       hooks/hooks.json                                      generated: the settings hooks and the mod
//       .mcp.json                                             generated: our MCP server
//       scripts/agentmash.mjs                                 the shim every package carries (cli/plugins/shim)
//       hooks/mod/                                            the mod, written by hand (not generated)
//   cli/plugins/claude-code/public/                           for the public repositories, never pushed from here
//
// The layout follows cli/codex/marketplace (a marketplace folder with the
// plugin under plugins/), so `npx agentmash claude` copies one folder out of
// the package the way `npx agentmash codex` does. The recon note says why the
// plugin is not at cli/plugins/claude-code/agentmash as the plan first said.

import { LAUNCHER_PATH, launcherText } from '../shim/package.mjs';

export const MARKET = 'cli/plugins/claude-code/marketplace';
export const PLUGIN_DIR = `${MARKET}/plugins/agentmash`;
export const PUBLIC = 'cli/plugins/claude-code/public';

/** The one marketplace name we use everywhere, so the plugin is agentmash@agentmash wherever it was installed from. */
export const MARKETPLACE_NAME = 'agentmash';

/** The hooks module, relative to hooks/hooks.json. */
export const MOD_MODULE = './mod/register.mjs';

/**
 * The launcher every package carries (cli/plugins/shim/run.mjs, from the
 * harnesses part): it runs ~/.agentmash/hooks/<script> in-process when `npx
 * agentmash login` installed it, and otherwise answers as a hook with nothing
 * to say and exits 0, so a plugin installed from a marketplace alone never
 * holds an edit up; for mcp_server.mjs it falls back to the published package
 * at this version.
 */
const SHIM = LAUNCHER_PATH;

/**
 * The settings hooks, one entry per event, the same events, matchers, timeouts
 * and async flags `npx agentmash login` writes into Claude Code's settings
 * (HOOK_ENTRIES and machineHookEntry in cli/agentmash.mjs), so moving from the
 * settings file to the plugin changes nothing about when a hook runs or how
 * long Claude Code waits for it. cli/test/claude-code-plugin.test.mjs runs
 * login and compares the two, so they cannot drift.
 *
 * Each runs the shim in exec form (`command` and `args`, no shell), the form
 * login has always written, with ${CLAUDE_PLUGIN_ROOT} in full as Anthropic's
 * directory asks of a plugin's hook commands.
 */
const EDIT_TOOLS = 'Write|Edit|MultiEdit|NotebookEdit|write|edit|apply_patch';
const CHANGE_TOOLS = `${EDIT_TOOLS}|Bash|PowerShell`;
const run = (script, { timeout = 5, ...extra } = {}) => ({
  type: 'command',
  command: 'node',
  args: [`\${CLAUDE_PLUGIN_ROOT}/${SHIM}`, script, '--global'],
  timeout,
  ...extra,
});
export const PLUGIN_HOOKS = {
  SessionStart: [{ hooks: [run('session_start.mjs')] }],
  UserPromptSubmit: [{ hooks: [run('user_prompt_submit.mjs', { async: true }), run('prompt_note.mjs', { timeout: 3 })] }],
  PreToolUse: [{ matcher: CHANGE_TOOLS, hooks: [run('pre_tool_use.mjs')] }],
  PostToolUse: [{ matcher: CHANGE_TOOLS, hooks: [run('post_tool_use.mjs', { async: true })] }],
  SessionEnd: [{ hooks: [run('session_end.mjs', { timeout: 4 })] }],
  Stop: [{ hooks: [run('stop.mjs')] }],
};

/**
 * The marketplace entry for the plugin, as each marketplace lists it. The
 * description is the plugin's own; Claude Code reads plugin.json for an entry
 * with a relative source, and shows the entry's fields for any other.
 */
const entry = (plugin, source) => ({
  name: plugin.name,
  displayName: plugin.displayName,
  description: plugin.description,
  category: 'development',
  tags: ['team', 'multiplayer', 'collisions', 'claims', 'subagents'],
  source,
});

/**
 * The crew's two plugins as they are listed in agentmash-dev/agentmash-crew
 * today, sourced from that repository, so every marketplace named agentmash
 * lists the same three plugins: someone who registered ours can install the
 * crew from it, and never needs a second marketplace of the same name.
 */
const CREW_REPO = 'https://github.com/agentmash-dev/agentmash-crew.git';
const CREW = [
  {
    name: 'agentmash-crew',
    displayName: 'agentmash crew',
    description: '22 role agents with a shared crew protocol for parallel Claude Code work on one repository.',
    category: 'productivity',
    tags: ['multi-agent', 'subagents', 'coordination'],
    source: { source: 'git-subdir', url: CREW_REPO, path: 'plugin' },
  },
  {
    name: 'agentmash-lab',
    displayName: 'agentmash lab',
    description:
      "10 science agents run by the crew's coordinator: hypotheses with cross-field prior art, pre-registration locks, verified data, registered analyses, controls, an evidence judge, and venue agents for IEEE, ISEF, ML conferences and journals.",
    category: 'productivity',
    tags: ['multi-agent', 'science', 'research', 'reproducibility'],
    source: { source: 'git-subdir', url: CREW_REPO, path: 'lab' },
  },
];

const marketplace = (plugin, agentmashSource, { crew }) => ({
  name: MARKETPLACE_NAME,
  owner: { name: plugin.author.name, url: plugin.author.url },
  description: 'agentmash for Claude Code, and the agents that run a crew on one repository.',
  plugins: [entry(plugin, agentmashSource), ...crew],
});

export const claudeCode = {
  id: 'claude-code',
  harness: {
    name: 'Claude Code',
    // components.md, "Skills": a plugin skill runs as /<plugin>:<folder>.
    invoke: '/agentmash:<name>',
    vars: {
      install: 'npx agentmash@latest claude',
      howToInvoke:
        'In Claude Code the commands are skills of the agentmash plugin: type `/agentmash:` and the name, for example `{{mash}}`. ' +
        'With the plugin on, `/mash`, `/impact`, `/teammates`, `/who` and `/open` also answer at once, without a turn.',
      // Claude Code's own subagent tools (the Agent tool spawns one, ListAgents lists them),
      // and its headless run for a session without them
      spawnTool: 'Agent',
      listAgentsTool: 'ListAgents',
      headlessRun: 'claude -p --permission-mode acceptEdits "<task and files>"',
    },
    // The commands part settled this: the description stays out of the context
    // ("Description not in context, full skill loads when invoked", skills docs).
    userOnly: { frontmatter: { 'disable-model-invocation': true } },
  },
  owns: [`${PLUGIN_DIR}/skills`, `${PLUGIN_DIR}/scripts`, `${MARKET}/.claude-plugin`, PUBLIC],
  emit(source, kit) {
    const { plugin } = source;
    const { name } = source.mcpServer;
    const files = [
      [`${MARKET}/.claude-plugin/marketplace.json`, kit.json(marketplace(plugin, './plugins/agentmash', { crew: CREW }))],
      [
        `${PLUGIN_DIR}/.claude-plugin/plugin.json`,
        kit.json({
          ...kit.basics,
          displayName: plugin.displayName,
          repository: 'https://github.com/agentmash-dev/agentmash-cli',
        }),
      ],
      ...kit.skills(`${PLUGIN_DIR}/skills`),
      [
        `${PLUGIN_DIR}/hooks/hooks.json`,
        kit.json({
          description: 'agentmash: the hooks `npx agentmash login` used to write into your settings, and the mod that draws the pane and the band.',
          hooks: PLUGIN_HOOKS,
          modules: [MOD_MODULE],
        }),
      ],
      // The MCP server through the shim: login's copy when there is one, else the published CLI at this version.
      [`${PLUGIN_DIR}/.mcp.json`, kit.json({ mcpServers: { [name]: { command: 'node', args: [`\${CLAUDE_PLUGIN_ROOT}/${SHIM}`, 'mcp_server.mjs'] } } })],
      // agentmash-dev/agentmash-cli: a marketplace at the repository's root, the plugin at its path there
      [`${PUBLIC}/agentmash-cli/.claude-plugin/marketplace.json`, kit.json(marketplace(plugin, `./${PLUGIN_DIR}`, { crew: CREW }))],
      // agentmash-dev/agentmash-crew: the one entry to add to the crew's own marketplace, the plugin from
      // agentmash-cli at the release tag. Only the entry: the crew's own entries change on their own schedule.
      [
        `${PUBLIC}/agentmash-crew/agentmash-entry.json`,
        kit.json(entry(plugin, { source: 'git-subdir', url: 'https://github.com/agentmash-dev/agentmash-cli.git', path: PLUGIN_DIR, ref: `v${plugin.version}` })),
      ],
    ];
    // the harness id makes the launcher report the hooks' surface as plugin:claude-code (the surfaces contract)
    files.push([`${PLUGIN_DIR}/${SHIM}`, launcherText(plugin.version, 'claude-code')]);
    return files;
  },
};
