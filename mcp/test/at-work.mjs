// A signed-in person at work: a repository, the lobby of shared-lobby.mjs, and an MCP client on the server, for the
// tests of the tools that ask the person.

import { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { REF, USER, startSharedLobby } from './shared-lobby.mjs';
import { tempDir } from './tmp.mjs';

export const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'hooks');
// days are said in the reader's own time, so the reader is put where the contract's times are written
export const baseEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTMASH_|CLAUDE)/.test(k))), TZ: 'UTC' };
const open = [];
// after each test and not at the end of the file: a hundred servers waiting for it are more memory than CI's runner has
afterEach(() => Promise.all(open.splice(0).map((close) => close())));

/**
 * A signed-in repository, a lobby and a client on the server. `answers` is what the person says to each question, in
 * order: a client with it says it can ask. Without it the client says it cannot. An answer is the word they choose, or
 * a whole result, or a function that gives one. `connected: false` is a folder with no repository. `server` is a lobby
 * of its own to ask instead of the small one, with alice's sign-in and a repository there: `{ url, token, ref, key }`.
 */
export async function setUp({ answers = null, state = {}, env = {}, hooks = HOOKS, clientName = 'claude-code', connected = true, signedIn = true, server = null } = {}) {
  const lobby = server ?? (await startSharedLobby(state));
  const project = fs.realpathSync(tempDir('agentmash-share-repo-'));
  fs.mkdirSync(path.join(project, '.claude', 'agentmash'), { recursive: true });
  if (connected) fs.writeFileSync(path.join(project, '.claude', 'agentmash', 'config.json'), JSON.stringify({ url: lobby.url, room: server?.key ?? 'mash_sharetestsharetestsha', room_ref: server?.ref ?? REF }));
  const home = fs.realpathSync(tempDir('agentmash-share-home-'));
  fs.mkdirSync(path.join(home, '.agentmash'), { recursive: true });
  if (signedIn) fs.writeFileSync(path.join(home, '.agentmash', 'user.json'), JSON.stringify({ url: lobby.url, token: server?.token ?? USER, login: 'alice' }));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(hooks, 'mcp_server.mjs')],
    env: { ...baseEnv, HOME: home, AGENTMASH_HOME: home, CLAUDE_PROJECT_DIR: project, AGENTMASH_DEV: 'alice', ...env },
    stderr: 'pipe',
  });
  const client = new Client({ name: clientName, version: '0.0.0' }, answers ? { capabilities: { elicitation: {} } } : undefined);
  const asked = [];
  if (answers) {
    client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
      asked.push(params);
      const said = answers[asked.length - 1];
      if (typeof said === 'function') return said(params);
      return typeof said === 'string' ? { action: 'accept', content: { answer: said } } : (said ?? { action: 'cancel' });
    });
  }
  await client.connect(transport);
  open.push(async () => {
    await client.close();
    if (server) return;
    await lobby.close();
    assert.deepEqual(lobby.audited(), [], 'no test here made a preview others can see in an audit');
  });
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
    fs.writeFileSync(path.join(project, name), text);
    return path.join(project, name);
  };
  const call = async (name, args = {}, meta = undefined) => {
    const result = await client.callTool({ name, arguments: args, ...(meta ? { _meta: meta } : {}) });
    return { text: result.content.map((c) => c.text).join('\n'), isError: result.isError === true };
  };
  return { lobby, project, home, client, asked, write, call, share: (args) => call('share_context', args) };
}

/** The token a preview gives a client that cannot ask. */
export const tokenIn = (text) => /with confirm "([^"]+)"/.exec(text)?.[1];
