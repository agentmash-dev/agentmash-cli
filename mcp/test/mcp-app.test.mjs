// The room view as an MCP App: hooks/mcp_server.mjs loads hooks/mcp_app.mjs (the harnesses part's generated module)
// when it is there, and offers it only to a client that says it draws Apps. What these pin, with a fake module of the
// same interface in a copy of the hooks: with no module, or a client that draws none, the server is exactly what it
// was (no resources, no _meta, the same text); with both, the client sees resources, mash_overview and impact carry
// their App and their answers carry the data it draws from; and a module that throws costs nothing but itself.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ListResourcesResultSchema } from '@modelcontextprotocol/sdk/types.js';

import { tempDir } from './tmp.mjs';

const MCP_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const HOOKS = path.join(MCP_DIR, '..', 'hooks');
const KEY = 'mash_mcpappmcpappmcpappmc';
const REF = 'rm_0123456789';
const USER = 'amu_mcpappmcpappmcpappmcpappmcpa';

const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AGENTMASH_') && k !== 'CLAUDE_PROJECT_DIR'));

/** A module of mcp_app.mjs's interface: it draws for a client whose capabilities say fakeApps. */
const FAKE_APP = `
export const drawsApps = (c) => Boolean(c?.experimental?.fakeApps);
export const withUi = (tool) => (['mash_overview', 'impact'].includes(tool.name) ? { ...tool, _meta: { ui: { resourceUri: 'ui://agentmash/' + tool.name } } } : tool);
export const resources = () => ({ resources: [{ uri: 'ui://agentmash/room', name: 'room', mimeType: 'text/html;profile=mcp-app' }] });
export const read = (uri) => ({ contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: '<p>the room</p>' }] });
export const attach = (kind, result, data) => ({ ...result, structuredContent: { kind, keys: Object.keys(data).sort() } });
`;
const THROWING_APP = FAKE_APP.replace("export const attach = (kind, result, data) =>", "export const attach = () => { throw new Error('boom'); }; const unused = (kind, result, data) =>");

/** The module as it ships, not a stand-in for it. */
const OWN_APP = Symbol('hooks/mcp_app.mjs');

/** A copy of the hooks with `app` as its mcp_app.mjs (none when null, its own for OWN_APP), and the script that starts its server. */
function hooksWith(app) {
  const dir = fs.realpathSync(tempDir('agentmash-mcp-app-hooks-'));
  fs.cpSync(HOOKS, dir, { recursive: true, filter: (src) => !src.includes(`${path.sep}test`) && (app === OWN_APP || !src.endsWith('mcp_app.mjs')) });
  if (typeof app === 'string') fs.writeFileSync(path.join(dir, 'mcp_app.mjs'), app);
  const start = path.join(dir, 'start.mjs');
  fs.writeFileSync(start, `import { start } from ${JSON.stringify(pathToFileURL(path.join(dir, 'mcp_server.mjs')).href)};\nawait start();\n`);
  return start;
}

async function startServer({ shared = null, noTasks = false } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const url = new URL(req.url, 'http://localhost');
      requests.push(url.pathname);
      const send = (body) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/api/v1/room') return send({ room_ref: REF });
      if (url.pathname === '/api/v1/lobby/members') return send({ you: 'carol', members: [], invited: [], space: null });
      if (url.pathname === '/activity') return send({ label: 'app', sessions: [], claims: [], hot_files: [], you: ['carol'] });
      if (url.pathname === '/collisions') return send({ collisions: [], reconcile_mode: 'approve' });
      if (url.pathname === '/claims') return send({ claims: [] });
      if (url.pathname === '/api/v1/lobby/spaces') return send({ you: 'carol', spaces: [{ id: 'sp_acmeacmeacmeacmeacmeac', name: 'Acme', home_room_ref: REF, rooms: [{ room_ref: REF, repo: 'acme/app', you_open: true }] }] });
      if (url.pathname === '/api/v1/lobby/shared-context' && shared) return send(shared);
      if (url.pathname.endsWith('/tasks') && !noTasks) return send({ tasks: [{ id: 'tk_1', number: 3, title: 'Ship it', status: 'in_progress', assignees: [{ kind: 'agent', owner: 'bob', agent: 'codex', session_id: null }] }, { id: 'tk_2', number: 4, title: 'Try it', status: 'in_progress', assignees: [] }], agent_writes: true });
      if (url.pathname === '/api/v1/lobby/impact') {
        return send({ form: 'space', space: { id: 'sp_acmeacmeacmeacmeacmeac', name: 'Acme' }, window: { since: new Date(Date.now() - 7 * 86_400_000).toISOString(), until: new Date().toISOString() }, totals: { warnings: { active: 0, stale: 0, parallel: 0, recent: 0, nearby: 0 }, steered: 0, proceeded: 0, proceeded_acknowledged: 0, pending: 0, overlaps_to_people: 0, collisions_settled_before_merge: 0, claims_made: 0, routed_around_claims: 0, people_active: 0, agents_active: 0, agent_minutes: 0, parallel_agent_minutes: 0 }, by_tool: [], by_surface: [], per_day: [], hot_files: [], people: [], generated_at: new Date().toISOString(), source: 'live' });
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'no', code: 'not_found' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((r) => server.close(r)) };
}

async function connect(url, script, { draws }) {
  const project = fs.realpathSync(tempDir('agentmash-mcp-app-repo-'));
  fs.mkdirSync(path.join(project, '.claude', 'agentmash'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude', 'agentmash', 'config.json'), JSON.stringify({ url, room: KEY, room_ref: REF }));
  const home = tempDir('agentmash-mcp-app-home-');
  fs.mkdirSync(path.join(home, '.agentmash'), { recursive: true });
  fs.writeFileSync(path.join(home, '.agentmash', 'user.json'), JSON.stringify({ url, token: USER, login: 'carol' }));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [script],
    env: { ...baseEnv, AGENTMASH_HOME: home, CLAUDE_PROJECT_DIR: project, AGENTMASH_DEV: 'carol' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'claude-code', version: '0.0.0' }, { capabilities: draws ? { experimental: { fakeApps: {} }, extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } : {} });
  await client.connect(transport);
  return client;
}

const listResources = (client) => client.request({ method: 'resources/list', params: {} }, ListResourcesResultSchema);

for (const [what, app, draws] of [
  ['no module (production today), a client that draws Apps', null, true],
  ['a module, and a client that draws none', FAKE_APP, false],
]) {
  test(`${what}: the server is what it was, no resources, no _meta, the same text`, async () => {
    const server = await startServer();
    const client = await connect(server.url, hooksWith(app), { draws });
    try {
      assert.equal(client.getServerCapabilities().resources, undefined);
      const { tools } = await client.listTools();
      assert.ok(tools.every((t) => t._meta === undefined));
      await assert.rejects(listResources(client), /method not found/i, 'as today');
      await assert.rejects(client.request({ method: 'resources/read', params: { uri: 'ui://agentmash/room' } }, ListResourcesResultSchema), /method not found/i);
      const overview = await client.callTool({ name: 'mash_overview', arguments: {} });
      assert.equal(overview.structuredContent, undefined);
      assert.ok(!server.requests.includes('/claims') && !server.requests.some((p) => p.endsWith('/tasks') || p.endsWith('/shared-context')), 'nothing asked for an App nobody draws');
    } finally {
      await client.close();
      await server.close();
    }
  });
}

test('a module and a client that draws Apps: resources, the App on mash_overview and impact, and the data it draws from', async () => {
  const server = await startServer();
  const client = await connect(server.url, hooksWith(FAKE_APP), { draws: true });
  try {
    assert.deepEqual(client.getServerCapabilities().resources, {});
    const { tools } = await client.listTools();
    const withApp = tools.filter((t) => t._meta?.ui?.resourceUri).map((t) => t.name).sort();
    assert.deepEqual(withApp, ['impact', 'mash_overview']);
    assert.deepEqual((await listResources(client)).resources.map((r) => r.uri), ['ui://agentmash/room']);
    const read = await client.readResource({ uri: 'ui://agentmash/room' });
    assert.match(read.contents[0].text, /the room/);
    const overview = await client.callTool({ name: 'mash_overview', arguments: {} });
    assert.deepEqual(overview.structuredContent, { kind: 'room', keys: ['activity', 'claims', 'collided', 'members', 'server', 'shared', 'space', 'tasks'] });
    assert.ok(overview.content[0].text.length > 0, 'the text is still there');
    assert.ok(server.requests.includes('/claims') && server.requests.some((p) => p.endsWith('/tasks')), 'claims and the tasks in progress, for the App');
    const impact = await client.callTool({ name: 'impact', arguments: {} });
    assert.deepEqual(impact.structuredContent, { kind: 'impact', keys: ['impact', 'server', 'space'] }, 'the keys the module reads (its interface, cli/plugins/mcp-app/app.mjs)');
  } finally {
    await client.close();
    await server.close();
  }
});

test('the App as it ships gets the newest files shared with the person, and no such part from a server that has none', async () => {
  const received = { items: ['one.md', 'two.md', 'three.md', 'four.md'].map((title) => ({ id: 'cx_1', title, sender: 'bob' })), next: null };
  received.items.unshift({ id: 'cx_2', title: 'gone.md', sender: 'bob', taken_back_at: '2026-12-27T08:00:00.000Z' }, { id: 'cx_3', title: 'quiet.md', sender: 'dave', muted: true });
  const newest = ['one.md', 'two.md', 'three.md'].map((title) => ({ from: 'bob', title }));
  for (const [shared, drawn] of [
    [{ received, source: 'live' }, { count: 4, more: false, newest }],
    [{ received, source: 'stub' }, null],
    [null, null],
  ]) {
    const server = await startServer({ shared });
    const client = await connect(server.url, hooksWith(OWN_APP), { draws: true });
    try {
      const { structuredContent: view, content } = await client.callTool({ name: 'mash_overview', arguments: {} });
      assert.deepEqual(view.shared, drawn);
      assert.doesNotMatch(content[0].text, /one\.md/, 'the text is as it was');
    } finally {
      await client.close();
      await server.close();
    }
  }
});

test("the App as it ships draws the space's tasks in progress and opens the space's own page, and says unknown only of tasks that could not be read", async () => {
  for (const [noTasks, drawn] of [
    [false, [{ id: 'T-3', title: 'Ship it', assignee: 'bob' }, { id: 'T-4', title: 'Try it', assignee: '' }]],
    [true, 'unknown'],
  ]) {
    const server = await startServer({ noTasks });
    const client = await connect(server.url, hooksWith(OWN_APP), { draws: true });
    try {
      const { structuredContent: view } = await client.callTool({ name: 'mash_overview', arguments: {} });
      assert.deepEqual(view.tasks, drawn);
      assert.equal(view.space.link, `${server.url}/app/s/sp_acmeacmeacmeacmeacmeac`);
    } finally {
      await client.close();
      await server.close();
    }
  }
});

test('the App as it ships draws the impact that was counted, for a space and for a session', async () => {
  const server = await startServer();
  const client = await connect(server.url, hooksWith(OWN_APP), { draws: true });
  try {
    const views = [];
    for (const args of [{}, { session: 'a-session' }]) {
      const { structuredContent: view } = await client.callTool({ name: 'impact', arguments: args });
      assert.equal(view.view, 'agentmash.impact');
      assert.equal(view.state, 'ok', 'a server that answered is never drawn as one that could not be reached');
      assert.equal(view.impact.state, 'ok');
      views.push(view);
    }
    assert.equal(views[0].space.name, 'Acme');
    assert.equal(views[0].space.analytics, `${server.url}/app/s/sp_acmeacmeacmeacmeacmeac/analytics`);
  } finally {
    await client.close();
    await server.close();
  }
});

test('a module that throws as it attaches costs only itself: the text answer comes back as it is', async () => {
  const server = await startServer();
  const client = await connect(server.url, hooksWith(THROWING_APP), { draws: true });
  try {
    const overview = await client.callTool({ name: 'mash_overview', arguments: {} });
    assert.equal(overview.isError ?? false, false);
    assert.equal(overview.structuredContent, undefined);
    assert.ok(overview.content[0].text.length > 0);
  } finally {
    await client.close();
    await server.close();
  }
});
