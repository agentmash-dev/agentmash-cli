// The Gemini CLI extension, written to cli/plugins/gemini/agentmash/ by cli/plugins/build.mjs.
//
// A Gemini CLI extension is a folder with gemini-extension.json at its root
// (https://geminicli.com/docs/extensions/reference/): MCP servers and themes
// in the manifest, a context file, commands as commands/*.toml, skills in
// skills/, and hooks in hooks/hooks.json, which Gemini CLI reads only in the
// shape {"hooks": {...}} (extension-manager.ts, loadExtensionHooks).
//
// Gemini CLI has no setting that keeps a skill from the model: the model
// activates any skill it is shown, and people can only list, enable or
// disable them (https://geminicli.com/docs/cli/skills/). So the commands go
// in twice over, each in the form that fits: every command as a custom
// command a person types (`/mash-help`), whose prompt is the command's text,
// and only the commands the model may invoke on its own (MODEL_INVOCABLE)
// also as skills. A custom command costs the model nothing until it is typed.
//
// The hooks are the five login has always written to ~/.gemini/settings.json
// (geminiHooks in cli/agents/gemini.mjs), each through the launcher, so the
// same folder works from the gallery on a machine login never ran on.

import { LAUNCHER_PATH, launcherText } from '../shim/package.mjs';
import { TOKENS } from '../../theme/theme.mjs';

export const GEMINI_DIR = 'cli/plugins/gemini/agentmash';

/** Its own two edit tools, anchored, and with the shell for reports: the same matchers as login's entries. */
const EDIT_MATCHER = '^(write_file|replace)$';
const REPORT_MATCHER = '^(write_file|replace|run_shell_command)$';

/**
 * The launcher, named whole: ${extensionPath} and ${/} are filled in by
 * Gemini CLI in hooks.json and gemini-extension.json, on every OS. Gemini CLI
 * runs a hook with `bash -c` (PowerShell on Windows), so the path is quoted.
 */
const LAUNCHER = `\${extensionPath}\${/}${LAUNCHER_PATH.split('/').join('${/}')}`;

/**
 * The hooks, in an extension's shape. Every command runs the generic hook in
 * Gemini CLI's dialect with --global, as login's entries do, and is named
 * (agentmash-*) so `/hooks disable` and hooksConfig.disabled go by the same
 * names as before. The generic hook answers well inside each timeout: its
 * own guard ends a check at the room's budget.
 */
export function geminiPluginHooks() {
  const hook = (name, event, timeout, description) => ({
    name,
    type: 'command',
    command: `node "${LAUNCHER}" agent_hook.mjs ${event} --global --client gemini`,
    description,
    timeout,
  });
  return {
    hooks: {
      BeforeTool: [
        { matcher: EDIT_MATCHER, hooks: [hook('agentmash-pre-edit', 'pre_edit', 6000, "AgentMash: warns the agent before it edits a file a teammate's agent is in")] },
      ],
      AfterTool: [{ matcher: REPORT_MATCHER, hooks: [hook('agentmash-post-edit', 'post_edit', 5000, 'AgentMash: tells your team which files the agent changed')] }],
      BeforeAgent: [
        { hooks: [hook('agentmash-prompt', 'prompt', 5000, 'AgentMash: tells your team what the agent is working on, and the agent who on the team is working near it')] },
      ],
      SessionStart: [{ hooks: [hook('agentmash-session-start', 'session_start', 6000, 'AgentMash: tells the agent who on the team is working on the same branch')] }],
      SessionEnd: [{ hooks: [hook('agentmash-session-end', 'session_end', 3000, "AgentMash: tells your team the agent's session has ended")] }],
    },
  };
}

const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/**
 * A theme in our colours, from the terminal theme every agentmash screen
 * reads (cli/theme/theme.mjs), in Gemini CLI's custom theme shape
 * (packages/cli/src/ui/themes/theme.ts, createCustomTheme). It is offered,
 * never switched on: a person picks it with /theme, where it shows as
 * "agentmash (agentmash)".
 */
export const geminiTheme = () => ({
  name: 'agentmash',
  type: 'custom',
  background: { primary: '#0b0b0c' },
  text: { primary: hex(TOKENS.white), secondary: hex(TOKENS.muted), link: hex(TOKENS.blue), accent: hex(TOKENS.blueLight) },
  status: { success: hex(TOKENS.ok), warning: hex(TOKENS.warn), error: hex(TOKENS.danger) },
  ui: { comment: hex(TOKENS.muted), symbol: hex(TOKENS.muted), active: hex(TOKENS.blue), focus: hex(TOKENS.blue), gradient: [hex(TOKENS.blue), hex(TOKENS.blueLight)] },
});

/** The context file: what a refused edit from agentmash means and what the claims are for, in as few lines as the Cursor rule. */
const CONTEXT = `# agentmash

Teammates' agents may be editing this repository at the same time, and agentmash tells you when.

- When an edit is refused with an agentmash warning, read it: it names who is in that file and what they did. Choose another file, or make the same edit again if the user wants to go ahead, and it goes through.
- Before a change that spans several files, call the agentmash \`claim_work\` tool with those paths, and \`release_claim\` when you are done.
- To answer who is working on what, use the agentmash MCP tools rather than guessing from git.
`;

/**
 * One command as a Gemini CLI custom command: its description for /help, and
 * its text as the prompt. The prompt has no {{args}}, so Gemini CLI appends
 * what the person typed after it, which is what each command reads as its
 * arguments. A literal string carries the text as it is; the build refuses a
 * text that would end it early or that Gemini CLI would read as a shell
 * command (!{...}) or a file to inline (@{...}).
 */
export function commandToml(description, body) {
  if (body.includes("'''")) throw new Error("a command's text has ''' in it, which would end its TOML string");
  if (/[!@]\{/.test(body)) throw new Error("a command's text has !{ or @{ in it, which Gemini CLI would run or inline");
  const desc = JSON.stringify(description);
  return `description = ${desc}\nprompt = '''\n${body.replace(/^\n+/, '')}'''\n`;
}

/** The body of a SKILL.md: what comes after its frontmatter. */
const bodyOf = (text) => /^---\n[\s\S]*?\n---\n([\s\S]*)$/.exec(text)?.[1] ?? text;
/** The description in a SKILL.md's frontmatter. */
const descriptionOf = (text) => /^description:\s*(.*)$/m.exec(text)?.[1]?.trim() ?? '';

export const gemini = {
  id: 'gemini',
  harness: {
    name: 'Gemini CLI',
    // a custom command is typed as /<file name> (https://geminicli.com/docs/cli/custom-commands/)
    invoke: '/<name>',
    vars: {
      install: 'npx agentmash@latest login',
      howToInvoke: 'In Gemini CLI the commands are custom commands. Type `/` and the name, for example `{{mash}}`.',
      // Gemini CLI starts a subagent with its invoke_agent tool (core/src/tools/tool-names.ts, AGENT_TOOL_NAME); it has
      // no tool that lists them, so the subagents command's "if you have it" finds none here and goes on without it
      spawnTool: 'invoke_agent',
      listAgentsTool: 'list_agents',
      // its non-interactive run, edits approved and nothing else (cli/src/config/config.ts, --prompt and --approval-mode)
      headlessRun: 'gemini -p "<task and files>" --approval-mode auto_edit',
    },
  },
  owns: [GEMINI_DIR],
  emit({ plugin, commands }, kit) {
    const manifest = {
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      contextFileName: 'GEMINI.md',
      mcpServers: { agentmash: { command: 'node', args: [LAUNCHER, 'mcp_server.mjs'] } },
      themes: [geminiTheme()],
    };
    const files = [
      [`${GEMINI_DIR}/gemini-extension.json`, kit.json(manifest)],
      [`${GEMINI_DIR}/GEMINI.md`, CONTEXT],
      [`${GEMINI_DIR}/hooks/hooks.json`, kit.json(geminiPluginHooks())],
      [`${GEMINI_DIR}/${LAUNCHER_PATH}`, launcherText(plugin.version, 'gemini')],
    ];
    for (const command of commands) {
      const [[, text]] = kit.skill(command);
      files.push([`${GEMINI_DIR}/commands/${command.name}.toml`, commandToml(descriptionOf(text), bodyOf(text))]);
      if (command.modelInvocable) files.push(...kit.skill(command).map(([file, t]) => [`${GEMINI_DIR}/skills/${command.name}/${file}`, t]));
    }
    return files;
  },
};
