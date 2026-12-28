// The room view as an MCP App (hooks/mcp_app.mjs, generated from cli/plugins/mcp-app): what the MCP server
// asks of it, what the view holds and never holds, and the page itself, drawn in headless Chrome from the
// fixtures and spoken to the way a host speaks to it. No host and no server is involved.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { CLI_DIR } from './fixtures/machine.mjs';
import { tempDir } from './fixtures/tmp.mjs';

const REPO = path.join(CLI_DIR, '..');
const app = await import(pathToFileURL(path.join(REPO, 'hooks', 'mcp_app.mjs')).href);
const { ROOM_CASES, IMPACT_CASES, IMPACT_SPACE } = await import(pathToFileURL(path.join(CLI_DIR, 'plugins', 'mcp-app', 'fixtures.mjs')).href);
const CHROME = process.env.CHROME || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : null);
const noChrome = !CHROME || !fs.existsSync(CHROME) ? 'no Chrome on this machine to draw the page with' : false;
const TEXT = { content: [{ type: 'text', text: 'the text every host gets' }] };

test('a host is offered the view only when it says it draws MCP Apps', () => {
  assert.equal(app.drawsApps({ extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } }), true);
  for (const caps of [undefined, {}, { extensions: {} }, { extensions: { 'io.modelcontextprotocol/ui': {} } }, { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html'] } } }]) {
    assert.equal(app.drawsApps(caps), false, JSON.stringify(caps));
  }
});

test('mash_overview and impact carry the resource, and nothing else changes', () => {
  const overview = { name: 'mash_overview', description: 'd', inputSchema: {} };
  assert.deepEqual(app.withUi(overview), { ...overview, _meta: { ui: { resourceUri: 'ui://agentmash/room' } } });
  assert.deepEqual(overview, { name: 'mash_overview', description: 'd', inputSchema: {} }, 'the server\'s own entry is left as it was');
  assert.equal(app.withUi({ name: 'impact' })._meta.ui.resourceUri, 'ui://agentmash/room');
  const claim = { name: 'claim_work' };
  assert.equal(app.withUi(claim), claim);
});

test('the resource is one self-contained page that fetches nothing and writes data only as text', () => {
  assert.deepEqual(app.resources().resources.map((r) => [r.uri, r.mimeType]), [['ui://agentmash/room', 'text/html;profile=mcp-app']]);
  const [content] = app.read('ui://agentmash/room').contents;
  assert.equal(content.mimeType, 'text/html;profile=mcp-app');
  assert.equal(content._meta.ui.csp, undefined, "no domains: the host's strictest policy fits a page that fetches nothing");
  assert.match(content.text, /^<!doctype html>/i);
  assert.doesNotMatch(content.text, /\b(?:src|href)=["']https?:|@import|url\(|fetch\(|XMLHttpRequest|WebSocket/, 'nothing from the network');
  assert.doesNotMatch(content.text, /innerHTML|insertAdjacentHTML|document\.write/, 'data goes on the page as text nodes');
  assert.throws(() => app.read('ui://agentmash/other'), /no resource/);
});

test('the room view: people you first and then by name, their agents and files, claims, collisions, hot files, tasks and the impact line', () => {
  const result = app.attach('room', TEXT, ROOM_CASES.busy);
  assert.deepEqual(result.content, TEXT.content, 'the text stays the answer');
  const view = result.structuredContent;
  assert.equal(view.view, 'agentmash.room');
  assert.equal(view.state, 'ok');
  assert.deepEqual(view.people.map((p) => p.login), ['rin', 'kofi', 'lena', 'tomas'], 'never ordered by activity: no list reads as a ranking');
  assert.deepEqual(view.people[1].agents.map((a) => [a.tool, a.branch, a.files]), [['codex', 'feat/rate-limit', ['src/api/auth.ts', 'src/api/limits.ts']], ['cursor', 'feat/rate-limit', ['src/middleware/throttle.ts']]]);
  assert.equal(view.people[0].agents[0].more, 1, 'files past four are counted, not listed');
  assert.deepEqual(view.claims, [{ login: 'kofi', paths: ['src/api/limits.ts', 'src/middleware/'], until: ROOM_CASES.busy.claims.data.claims[0].expires_at }]);
  assert.deepEqual(view.collisions, [{ path: 'src/api/auth.ts', with: ['kofi'], branch: 'feat/rate-limit' }]);
  assert.deepEqual(view.hot, [{ path: 'src/api/auth.ts', by: ['kofi', 'rin'] }], 'a hot file settled since is no one\'s to look at');
  assert.deepEqual(view.tasks.map((t) => t.id), ['T-12', 'T-15']);
  assert.deepEqual(view.shared, { count: 4, more: false, newest: [{ from: 'kofi', title: 'api-names.md' }, { from: 'lena', title: 'release-checklist.md' }, { from: 'kofi', title: 'limits.md' }] });
  assert.equal(view.impact.form, 'session');
  assert.equal(view.impact.steered, 2);
  assert.equal(view.space.link, 'https://agentmash.dev/app/s/sp_0123456789abcdefghijkl', "the space's page in the cabinet");
  assert.doesNotMatch(JSON.stringify(view), /never shown/, "a session's task and a claim's sentence come from what an agent was asked: never in the view");
});

test('an unreachable server, a repository with no space and an empty space never read the same', () => {
  assert.equal(app.attach('room', TEXT, ROOM_CASES.unreachable).structuredContent.state, 'unreachable');
  assert.equal(app.attach('room', TEXT, { activity: { ok: false, reason: 'not_configured' }, members: { ok: false, reason: 'not_configured' } }).structuredContent.state, 'no_room');
  const alone = app.attach('room', TEXT, ROOM_CASES.alone).structuredContent;
  assert.equal(alone.state, 'ok');
  assert.deepEqual(alone.people.map((p) => p.login), ['rin']);
  // a part that was asked and failed is unknown; one never asked is left out
  const partial = app.attach('room', TEXT, { ...ROOM_CASES.busy, claims: { ok: false, reason: 'timeout' }, tasks: undefined }).structuredContent;
  assert.equal(partial.claims, 'unknown');
  assert.equal(partial.tasks, null);
  assert.equal(alone.shared, null, 'a server that shares no files has no such part, and is not said to have none');
  assert.equal(app.attach('room', TEXT, { ...ROOM_CASES.busy, shared: { ok: false } }).structuredContent.shared, 'unknown');
});

test('the impact view counts events only, and says when the numbers are an example', () => {
  const view = app.attach('impact', TEXT, IMPACT_CASES.space).structuredContent;
  assert.equal(view.view, 'agentmash.impact');
  assert.equal(view.impact.example, true, 'a stub is an example');
  assert.deepEqual(view.impact.warnings, IMPACT_SPACE.data.totals.warnings);
  assert.deepEqual(Object.keys(view.impact).filter((k) => /token|money|saved|cost|hour/i.test(k)), [], 'never tokens, money or time saved');
  assert.equal(view.space.analytics, 'https://agentmash.dev/app/s/sp_0123456789abcdefghijkl/analytics', "the space's analytics page in the cabinet");
  assert.equal(app.attach('impact', TEXT, { impact: { ok: false, reason: 'timeout' } }).structuredContent.state, 'unreachable');
});

test('a view that cannot be built only goes missing: the text result comes back as it was', () => {
  const odd = { get members() { throw new Error('boom'); } };
  assert.deepEqual(app.attach('room', TEXT, odd), TEXT);
});

/** The page with the view handed in as a host would, in `theme`; its text once drawn, as Chrome reads it. */
function drawn(result, theme = 'dark', { host = false } = {}) {
  const html = app.read('ui://agentmash/room').contents[0].text;
  const dir = tempDir('agentmash-mcp-app-');
  let file;
  if (!host) {
    file = path.join(dir, 'view.html');
    fs.writeFileSync(file, html.replace('<script>', `<script>window.__AGENTMASH_PREVIEW__ = ${JSON.stringify({ theme, result })};</script><script>`));
  } else {
    // a host: the view in a frame, answering ui/initialize and then handing over the result, as the spec's lifecycle has it
    fs.writeFileSync(path.join(dir, 'view.html'), html);
    file = path.join(dir, 'host.html');
    fs.writeFileSync(
      file,
      `<!doctype html><body><iframe id="v" src="view.html"></iframe><pre id="out"></pre><pre id="log"></pre><script>
        const frame = document.getElementById('v'); const seen = [];
        addEventListener('message', (e) => {
          const m = e.data; seen.push(m.method || 'answer');
          if (m.method === 'ui/initialize') frame.contentWindow.postMessage({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2026-01-26', hostContext: { theme: '${theme}' } } }, '*');
          if (m.method === 'ui/notifications/initialized') frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: ${JSON.stringify(result)} }, '*');
          setTimeout(() => { document.getElementById('out').textContent = frame.contentDocument.body.innerText; document.getElementById('log').textContent = seen.join(' '); }, 300);
        });
      </script></body>`
    );
  }
  const res = spawnSync(
    CHROME,
    ['--headless=new', '--disable-gpu', `--user-data-dir=${path.join(dir, 'profile')}`, '--allow-file-access-from-files', '--virtual-time-budget=3000', '--dump-dom', pathToFileURL(file).href],
    { encoding: 'utf8', timeout: 90_000 }
  );
  // a busy machine can stop Chrome on its way out after it printed the page: the page is what counts
  assert.match(res.stdout, /<\/html>/i, `Chrome printed no page (exit ${res.status}): ${res.stderr}`);
  return res.stdout.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
}

test('Chrome draws the busy room: the summary, people with their agents, and every section', { skip: noChrome }, () => {
  const text = drawn(app.attach('room', TEXT, ROOM_CASES.busy));
  for (const said of [
    'Space acme-web',
    'Kofi and Lena are online with 3 agents, and there is one active collision.',
    'Codex on feat/rate-limit',
    'Collisions',
    'held by kofi',
    'Tasks in progress',
    'Shared with you kofi api-names.md lena release-checklist.md kofi limits.md 4 files in all',
    'agentmash this session: warned your agent twice (1 ACTIVE COLLISION and 1 PARALLEL EDIT), and it steered away both times.',
    'Open this space on agentmash.dev',
  ]) assert.ok(text.includes(said), `${said}\n\nin: ${text}`);
});

test('Chrome draws the impact view in the words every surface uses: steered away, went ahead, still open, two or more agents at once', { skip: noChrome }, () => {
  const text = drawn(app.attach('impact', TEXT, IMPACT_CASES.space));
  assert.match(text, /In the last 7 days agentmash warned agents 23 times before an edit: 11 steered away, 10 went ahead and 2 still open\./);
  assert.match(text, /512 of them with two or more agents at once/);
  assert.match(text, /These are example numbers/);
});

test('Chrome draws an unreachable server and an empty space in different words', { skip: noChrome }, () => {
  assert.match(drawn(app.attach('room', TEXT, { ...ROOM_CASES.busy, shared: { ok: false } })), /We could not read the files shared with you just now, so treat it as unknown/);
  assert.match(drawn(app.attach('room', TEXT, ROOM_CASES.unreachable)), /We could not reach agentmash, so who is working here is unknown\. That is not the same as nobody\./);
  assert.match(drawn(app.attach('room', TEXT, ROOM_CASES.alone), 'light'), /You are the only one here so far, with 2 agents of your own working in parallel\./);
});

test('spoken to as a host speaks to it, the page asks to initialize, says it is ready, and draws the result it is handed', { skip: noChrome }, () => {
  const text = drawn(app.attach('room', TEXT, ROOM_CASES.busy), 'dark', { host: true });
  // the handshake in order (a size-changed may come between: the page reports its height as soon as it draws)
  assert.ok(text.indexOf('ui/initialize') !== -1 && text.indexOf('ui/initialize') < text.indexOf('ui/notifications/initialized'), text);
  assert.match(text, /Kofi and Lena are online with 3 agents/);
  const plain = drawn(TEXT, 'dark', { host: true });
  assert.match(plain, /the text every host gets/, 'a result with no view shows its text');
});
