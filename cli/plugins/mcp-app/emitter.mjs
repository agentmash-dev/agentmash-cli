// The MCP App, written to hooks/mcp_app.mjs by cli/plugins/build.mjs: app.mjs beside this file with
// room.html inlined as one string. It is generated into hooks/ rather than imported from here because the MCP
// server travels without the rest of the CLI: login copies hooks/ to ~/.agentmash/hooks, init copies the
// server into a repository, and the published package vendors hooks/ into cli/hooks. A server that finds no
// mcp_app.mjs beside it stays text-only, as before.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MCP_APP_FILE = 'hooks/mcp_app.mjs';
const PLACEHOLDER = '__ROOM_HTML__';

/** The module's text: app.mjs with the view in place of its placeholder, and a line saying where it came from. */
export function mcpAppModule() {
  const source = fs.readFileSync(path.join(HERE, 'app.mjs'), 'utf8');
  const html = fs.readFileSync(path.join(HERE, 'room.html'), 'utf8');
  if (!source.includes(PLACEHOLDER)) throw new Error(`cli/plugins/mcp-app/app.mjs no longer holds ${PLACEHOLDER}, so the module would carry no view`);
  // replaced by a function: a $ in the page is not a pattern
  return source.replace(PLACEHOLDER, () => JSON.stringify(html));
}

export const mcpApp = {
  id: 'mcp-app',
  // the commands are not this emitter's: it fills nothing
  harness: { name: 'the MCP App', invoke: '<name>', vars: {} },
  // one file, not a folder: nothing else in hooks/ is this emitter's to remove
  owns: [],
  emit: () => [[MCP_APP_FILE, mcpAppModule()]],
};
