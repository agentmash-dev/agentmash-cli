// The OpenCode 2 plugin, written to cli/plugins/opencode/agentmash/ by cli/plugins/build.mjs.
//
// OpenCode 2 rewrote its plugin API, and "V1 plugin implementations do not run in V2"
// (https://opencode.ai/docs/build/plugins/migrate-v1/), so the plugin login has always written for OpenCode 1
// (cli/agents/opencode.mjs) does nothing there. A v2 plugin is a default export { id, setup(ctx) } with no
// dependency (Plugin.define returns its argument, packages/plugin/src/promise/plugin.ts in anomalyco/opencode),
// loaded from a folder in a config folder's plugin/ by its server.js (packages/core/src/plugin/source-directory.ts
// and module.ts). OpenCode 1 reads only files there, never a folder, so this package sits beside the v1 file
// without OpenCode 1 seeing it.
//
// It carries the hooks login has always run for OpenCode (before an edit, after an edit or a shell command, a
// prompt, a session's end), in the envelope the opencode dialect already reads, through the launcher; and every
// command, typed as /mash, through ctx.command. The MCP server stays where login registers it, in OpenCode's
// config.

import { LAUNCHER_PATH, launcherText } from '../shim/package.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const OPENCODE_DIR = 'cli/plugins/opencode/agentmash';
const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.template.js');

/** The body of a SKILL.md: what comes after its frontmatter. */
const bodyOf = (text) => /^---\n[\s\S]*?\n---\n([\s\S]*)$/.exec(text)?.[1] ?? text;
const descriptionOf = (text) => /^description:\s*(.*)$/m.exec(text)?.[1]?.trim() ?? '';

/** server.js: the template with each command, filled for OpenCode, in place of its placeholder. */
export function opencodeServer(commands) {
  const template = fs.readFileSync(TEMPLATE, 'utf8');
  if (!template.includes('__COMMANDS__')) throw new Error(`${TEMPLATE} no longer holds __COMMANDS__`);
  // replaced by a function: a $ in a command's text is not a pattern
  return template.replace('__COMMANDS__', () => JSON.stringify(commands, null, 2));
}

export const opencode = {
  id: 'opencode',
  harness: {
    name: 'OpenCode',
    // a plugin's command is typed as /<name> (https://opencode.ai/docs/build/plugins/server/, ctx.command)
    invoke: '/<name>',
    vars: {
      install: 'npx agentmash@latest login',
      howToInvoke: 'In OpenCode the commands are typed commands. Type `/` and the name, for example `{{mash}}`.',
      // OpenCode 2's subagent tool (packages/core/src/tool/plugin/subagent.ts); it has none that lists them
      spawnTool: 'subagent',
      listAgentsTool: 'list_agents',
      // its non-interactive run (https://opencode.ai/docs/cli/)
      headlessRun: 'opencode run "<task and files>"',
    },
  },
  owns: [OPENCODE_DIR],
  emit({ plugin, commands }, kit) {
    const filled = commands.map((command) => {
      const [[, text]] = kit.skill(command);
      return { name: command.name, description: descriptionOf(text), text: bodyOf(text).replace(/^\n+/, '') };
    });
    return [
      [`${OPENCODE_DIR}/server.js`, opencodeServer(filled)],
      [`${OPENCODE_DIR}/${LAUNCHER_PATH}`, launcherText(plugin.version, 'opencode')],
      // no exports field: OpenCode then takes server.js as the plugin's server part
      [`${OPENCODE_DIR}/package.json`, kit.json({ name: 'agentmash-opencode', version: plugin.version, private: true, type: 'module' })],
    ];
  },
};
