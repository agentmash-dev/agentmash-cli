// `agentmash room`: a real room's readings. The server's view of the room
// (members, activity, collisions and the week's counted numbers, through the
// MCP server's own reading, so the window and `$mash` name the same people)
// and what this machine's hooks told its own agents before an edit (lib.mjs
// noteMoment), which never leaves the machine.

import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** How far back a window that opens reads this machine's moments: one that opens after a warning still shows it. */
const LOOK_BACK_MS = 10 * 60_000;

/** A moment as lib.mjs notes it, as the room's model reads a warning. */
export const asWarning = (m) => ({
  id: `${m.at}:${m.session ?? ''}:${m.file}`,
  at: m.at,
  session: m.session,
  tool: m.tool,
  level: m.level,
  file: m.file,
  other: m.login ? { login: m.login, tool: m.other_tool ?? null, mine: m.mine === true } : null,
});

/**
 * A reader for the room of the repository at `root`, with the hooks' modules
 * from `hookDir`. `read()` throws 'not_connected' for a repository with no
 * room, and the server's trouble when it does not answer; `room()` is the
 * room's id once a reading has said it.
 */
export async function liveReader(root, { hookDir, now = () => Date.now() }) {
  const [server, lib] = await Promise.all([
    import(pathToFileURL(path.join(hookDir, 'mcp_server.mjs')).href),
    import(pathToFileURL(path.join(hookDir, 'lib.mjs')).href),
  ]);
  const since = now() - LOOK_BACK_MS;
  let room = null;
  return {
    lib,
    room: () => room,
    async read() {
      const reading = await server.watchReading(root, { impact: true });
      room = reading.room ?? room;
      const local = (lib.readMoments?.(room, { since }) ?? []).map(asWarning);
      return { ...reading, local };
    },
  };
}
