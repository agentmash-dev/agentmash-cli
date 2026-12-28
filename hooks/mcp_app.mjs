// AgentMash's room view as an MCP App (https://modelcontextprotocol.io/extensions/apps/overview, spec
// 2026-01-26): for the hosts that draw one (Claude desktop, VS Code's Copilot, Cursor, Goose, ChatGPT and
// others), `mash_overview` and `impact` come back with the room view beside their text. Every other host
// gets the text alone, exactly as before. Generated into hooks/mcp_app.mjs from cli/plugins/mcp-app/ by
// cli/plugins/build.mjs, so it travels beside mcp_server.mjs wherever login and init copy the server; a change
// made to the copy in hooks/ does not last.
//
// THE INTERFACE mcp_server.mjs uses (it imports this file with a catch, so a server without it is text-only):
//
//   drawsApps(capabilities) -> boolean
//       whether the client said at initialize that it draws MCP Apps: capabilities.extensions
//       ["io.modelcontextprotocol/ui"].mimeTypes holds "text/html;profile=mcp-app". Only then does the server
//       add anything below, so a host that draws none sees no change at all.
//   withUi(tool) -> tool
//       a tools/list entry with _meta.ui.resourceUri added when it is mash_overview or impact; any other tool
//       comes back as it was.
//   resources() -> { resources: [...] }        the answer to resources/list: the one ui:// resource
//   read(uri) -> { contents: [...] }           the answer to resources/read; throws for any other uri
//   attach(kind, result, data) -> result
//       a tool's text result with structuredContent added for the view (the host keeps it out of the model's
//       context). `kind` is 'room' for mash_overview and 'impact' for impact. `result` is what the tool would
//       have answered ({ content: [...] }), and stays as it is. `data`, each part optional, with each
//       answer in the { ok, data, reason, detail } form the server's fetchJson gives:
//
//       'room':   { members, activity, collided, claims, tasks, impact, space, server }
//           members   the space's members (membersOf): data.members[] of { login, display_name, is_you, status,
//                     sessions[] of { agent, branch, files[] } }, data.label or data.repo the space's name
//           activity  /activity: data.sessions[] (when members could not be read), data.hot_files[] of
//                     { file_path, developers[], resolution }, data.label
//           collided  /collisions: data.collisions[] of { file_path, theirs[] of { developer, branch } }
//           claims    /claims: data.claims[] of { developer, paths[], expires_at }
//           tasks     the tracker's tasks in progress: data.tasks[] of { id, title, status, assignee }
//           impact    the impact answer for this session or the space (ImpactSession or ImpactSpace in
//                     server/src/impact-contract.ts), as { ok, data }
//           space     { id, name } when the server knows it, for the link into the cabinet
//           server    the server's URL (coordination.url), where the cabinet lives
//       'impact': { impact, space, server }, `impact` as above
//
// What the view shows, and never: people, their agents and the files those touch, claims, collisions, hot
// files, tasks in progress and the impact line, with the words every surface uses. Never a prompt, a
// transcript or what an agent was asked; a session's task, which comes from a prompt, is left out too. People
// are listed you first, then by login, so the list never reads as a ranking. A room that could not be reached
// and an empty one never read the same.

/** The extension's id, and the one content type it defines (the spec's "Extension Identifier" and "UI Resource Format"). */
export const EXTENSION = 'io.modelcontextprotocol/ui';
export const MIME = 'text/html;profile=mcp-app';
export const RESOURCE_URI = 'ui://agentmash/room';
/** The tools that carry the view. */
export const UI_TOOLS = new Set(['mash_overview', 'impact']);

/** The view, filled in by the build from room.html. */
const HTML = "<!doctype html>\n<!--\n  agentmash's room view, drawn by a host that renders MCP Apps beside the text of mash_overview or impact.\n  It reads only what the tool's result carries (structuredContent, built by app.mjs), asks the host for\n  nothing but its context, a size and to open a link, and fetches nothing: no network, no fonts, no images,\n  which is what the host's default content policy allows. Colours are the harness's tokens (the lobby's\n  apps/ui/src/styles.css, its dark :root set and its light one), picked by the host's theme. Data is put on\n  the page as text nodes only, never as markup.\n-->\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>agentmash</title>\n<style>\n  :root {\n    color-scheme: dark;\n    --text: #e4e4e4; --dim: #b2b2b2; --dimmer: #8c8c8c; --line: rgba(255, 255, 255, 0.08);\n    --accent: #88c0d0; --accent-text: #88c0d0; --live: #87b4f5; --bad: #e0868e; --warn: #ebcb8b; --done: #a3be8c;\n    --ui: -apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;\n    --mono: ui-monospace, 'JetBrains Mono', 'Cascadia Code', Menlo, Consolas, monospace;\n  }\n  :root[data-theme='light'] {\n    color-scheme: light;\n    --text: #161616; --dim: #4c4c4c; --dimmer: #575757; --line: rgba(10, 10, 10, 0.08);\n    --accent: #4e8494; --accent-text: #2f6675; --live: #365f9a; --bad: #97454f; --warn: #775b18; --done: #4f6b3a;\n  }\n  * { box-sizing: border-box; }\n  html, body { margin: 0; background: transparent; }\n  body { font: 14px/1.5 var(--host-sans, var(--ui)); color: var(--text); padding: 4px 2px 6px; -webkit-font-smoothing: antialiased; }\n  .space { font-weight: 600; font-size: 15px; margin: 0; }\n  .summary { margin: 2px 0 0; color: var(--dim); max-width: 64ch; }\n  section { margin-top: 18px; }\n  .label { font-size: 12px; color: var(--dimmer); margin: 0 0 6px; letter-spacing: 0.01em; }\n  ul { list-style: none; margin: 0; padding: 0; }\n  .person { padding: 6px 0; border-top: 1px solid var(--line); }\n  .person:first-child { border-top: 0; padding-top: 0; }\n  .who { display: flex; align-items: baseline; gap: 8px; }\n  .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; transform: translateY(-1px); background: transparent; box-shadow: inset 0 0 0 1px var(--dimmer); }\n  .dot.working { background: var(--live); box-shadow: none; }\n  .dot.online { background: var(--done); box-shadow: none; }\n  .dot.idle { background: var(--dimmer); box-shadow: none; }\n  .name { font-weight: 500; }\n  .state { color: var(--dimmer); font-size: 13px; }\n  .agent { margin: 2px 0 0 15px; color: var(--dim); font-size: 13px; }\n  .path { font-family: var(--mono); font-size: 12.5px; color: var(--text); }\n  .row { padding: 3px 0; color: var(--dim); font-size: 13px; }\n  .bad { color: var(--bad); }\n  .impact { margin-top: 18px; color: var(--dim); font-size: 13px; max-width: 70ch; }\n  .note { color: var(--dimmer); font-size: 13px; margin-top: 12px; max-width: 70ch; }\n  .text { white-space: pre-wrap; color: var(--dim); font-size: 13px; }\n  a.open { display: inline-block; margin-top: 16px; color: var(--accent-text); text-decoration: none; font-size: 13px; cursor: pointer; }\n  a.open:hover { text-decoration: underline; }\n  code { font-family: var(--mono); font-size: 12.5px; }\n</style>\n</head>\n<body>\n<main id=\"root\" aria-live=\"polite\"></main>\n<script>\n(() => {\n  'use strict';\n  const root = document.getElementById('root');\n  const TOOLS = { claude: 'Claude Code', 'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini CLI', antigravity: 'Antigravity', copilot: 'GitHub Copilot', opencode: 'OpenCode', devin: 'Devin' };\n  const STATE = { working: 'working', online: 'online', idle: 'idle', offline: 'offline' };\n\n  // ── talking to the host: JSON-RPC 2.0 over postMessage, as the spec's \"Transport Layer\" says ──────────────\n  let nextId = 1;\n  const waiting = new Map();\n  const host = window.parent && window.parent !== window ? window.parent : null;\n  function send(message) { if (host) host.postMessage({ jsonrpc: '2.0', ...message }, '*'); }\n  function request(method, params) {\n    const id = nextId++;\n    send({ id, method, params });\n    return new Promise((resolve, reject) => {\n      waiting.set(id, { resolve, reject });\n      setTimeout(() => { if (waiting.delete(id)) reject(new Error('the host did not answer')); }, 10000);\n    });\n  }\n  const notify = (method, params) => send({ method, params });\n\n  window.addEventListener('message', (event) => {\n    if (host && event.source !== host) return;\n    const m = event.data;\n    if (!m || m.jsonrpc !== '2.0') return;\n    if (m.id !== undefined && waiting.has(m.id) && !m.method) {\n      const w = waiting.get(m.id);\n      waiting.delete(m.id);\n      if (m.error) w.reject(new Error(m.error.message || 'error'));\n      else w.resolve(m.result);\n      return;\n    }\n    if (m.method === 'ui/notifications/tool-result') show(m.params || {});\n    else if (m.method === 'ui/notifications/host-context-changed') applyContext(m.params || {});\n    else if (m.method === 'ui/notifications/tool-cancelled') say('The call was cancelled before agentmash answered.');\n    else if (m.method === 'ui/resource-teardown' && m.id !== undefined) send({ id: m.id, result: {} });\n    else if (m.method === 'ping' && m.id !== undefined) send({ id: m.id, result: {} });\n  });\n\n  function applyContext(context) {\n    if (context.theme === 'light' || context.theme === 'dark') document.documentElement.dataset.theme = context.theme;\n    const vars = context.styles && context.styles.variables;\n    if (vars && typeof vars['--font-sans'] === 'string') document.documentElement.style.setProperty('--host-sans', vars['--font-sans']);\n  }\n\n  // the host sizes the frame to what is drawn: told on every change\n  let lastHeight = 0;\n  new ResizeObserver(() => {\n    const height = Math.ceil(document.documentElement.getBoundingClientRect().height);\n    if (height !== lastHeight) { lastHeight = height; notify('ui/notifications/size-changed', { width: Math.ceil(document.documentElement.clientWidth), height }); }\n  }).observe(document.documentElement);\n\n  // ── drawing ────────────────────────────────────────────────────────────────────────────────────────────\n  function el(tag, cls, text) {\n    const node = document.createElement(tag);\n    if (cls) node.className = cls;\n    if (text !== undefined) node.textContent = text;\n    return node;\n  }\n  const and = (items) => (items.length <= 1 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1]);\n  const num = (n) => Number(n).toLocaleString('en-US');\n  const times = (n, one, many) => (n === 1 ? one : num(n) + ' ' + many);\n  const count = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : num(n) + ' times');\n  const toolName = (id) => TOOLS[id] || (id ? id.charAt(0).toUpperCase() + id.slice(1) : 'An agent');\n  function until(iso) {\n    const t = Date.parse(iso);\n    if (!Number.isFinite(t)) return '';\n    const d = new Date(t);\n    return 'until ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');\n  }\n  function say(text) { root.replaceChildren(el('p', 'summary', text)); }\n\n  function link(view, words) {\n    const a = el('a', 'open', words);\n    a.href = view.space.link;\n    a.addEventListener('click', (e) => {\n      e.preventDefault();\n      request('ui/open-link', { url: view.space.link }).catch(() => {});\n    });\n    return a;\n  }\n\n  function summary(view) {\n    const others = view.people.filter((p) => !p.you);\n    const present = others.filter((p) => p.status === 'working' || p.status === 'online');\n    let team;\n    const mine = view.people.filter((p) => p.you).reduce((n, p) => n + p.agents.length, 0);\n    if (others.length === 0) {\n      team = view.roster === 'members' ? 'you are the only one here so far' : 'no teammate’s agent has reported work lately';\n      if (mine > 1) team += ', with ' + mine + ' agents of your own working in parallel';\n      // alone, a collision can only be between your own agents: said when there is one, and otherwise not at all\n      if (!Array.isArray(view.collisions) || view.collisions.length === 0) return team.charAt(0).toUpperCase() + team.slice(1) + '.';\n    }\n    else if (present.length === 0) team = others.length === 1 ? (others[0].name || others[0].login) + ' is not online right now' : 'none of your ' + others.length + ' teammates is online right now';\n    else {\n      const agents = present.reduce((n, p) => n + p.agents.length, 0);\n      const verb = present.every((p) => p.status === 'working') ? 'working' : 'online';\n      team = and(present.map((p) => p.name || p.login)) + (present.length === 1 ? ' is ' : ' are ') + verb + ' with ' + times(agents, 'one agent', 'agents');\n    }\n    const c = view.collisions;\n    const meets = c === 'unknown' ? 'we could not check for collisions' : !c || c.length === 0 ? 'there are no active collisions' : c.length === 1 ? 'there is one active collision' : 'there are ' + c.length + ' active collisions';\n    return team.charAt(0).toUpperCase() + team.slice(1) + ', and ' + meets + '.';\n  }\n\n  function personItem(p) {\n    const li = el('li', 'person');\n    const who = el('div', 'who');\n    who.append(el('span', 'dot ' + (STATE[p.status] || 'offline')), el('span', 'name', p.name || p.login));\n    who.append(el('span', 'state', (p.you ? 'you, ' : '') + (STATE[p.status] || 'offline')));\n    li.append(who);\n    for (const a of p.agents) {\n      const line = el('div', 'agent');\n      line.append(document.createTextNode(toolName(a.tool) + (a.branch ? ' on ' + a.branch : '') + (a.files.length ? ' · ' : '')));\n      a.files.forEach((f, i) => { if (i) line.append(document.createTextNode(', ')); line.append(el('span', 'path', f)); });\n      if (a.more) line.append(document.createTextNode(' and ' + a.more + ' more'));\n      li.append(line);\n    }\n    return li;\n  }\n\n  function section(label, items) {\n    const s = el('section');\n    s.append(el('p', 'label', label));\n    const ul = el('ul');\n    ul.append(...items);\n    s.append(ul);\n    return s;\n  }\n\n  function days(i) {\n    const span = i.window ? (Date.parse(i.window.until) - Date.parse(i.window.since)) / 86400000 : NaN;\n    return Number.isFinite(span) && span > 0 ? 'In the last ' + times(Math.round(span), 'day', 'days') : 'This week';\n  }\n\n  // the session's line, as the end-of-session receipt says it, and the space's sentence\n  function impactLine(i) {\n    if (!i) return null;\n    if (i.state !== 'ok') return el('p', 'impact', 'We could not read what agentmash counted, so the numbers are unknown.');\n    const levels = Object.keys(i.labels).filter((k) => i.warnings[k] > 0).map((k) => i.warnings[k] + ' ' + i.labels[k]);\n    const total = Object.values(i.warnings).reduce((a, b) => a + b, 0);\n    let text;\n    if (i.form === 'session') {\n      // the words every surface uses (overview.md): steered away, went ahead, still open\n      const parts = [];\n      if (i.steered) parts.push('steered away ' + (i.steered === total ? (total === 2 ? 'both times' : total === 1 ? '' : 'each time') : count(i.steered)));\n      if (i.proceeded) parts.push('went ahead ' + (i.proceeded === total ? (total === 2 ? 'both times' : total === 1 ? '' : 'each time') : count(i.proceeded)));\n      const after = parts.length ? 'it ' + and(parts.map((p) => p.trim())) : '';\n      const open = i.pending ? (parts.length ? '; ' : '') + times(i.pending, 'one is', 'are') + ' still open' : '';\n      text = total === 0\n        ? 'agentmash this session: no warnings so far' + (i.claims_made ? ', and your agent made ' + times(i.claims_made, 'one claim', 'claims') : '') + '.'\n        : 'agentmash this session: warned your agent ' + count(total) + (levels.length ? ' (' + and(levels) + ')' : '') + (after ? ', and ' + after : '') + open + '.';\n    } else {\n      const settled = [num(i.steered) + ' steered away', num(i.proceeded) + ' went ahead'].concat(i.pending ? [num(i.pending) + ' still open'] : []);\n      text = days(i) + ' agentmash warned agents ' + count(total) + ' before an edit' + (total ? ': ' + and(settled) + '.' : '.');\n    }\n    const p = el('p', 'impact', text);\n    if (i.example) p.append(document.createTextNode(' These are example numbers: this server does not count impact yet.'));\n    return p;\n  }\n\n  // what the space form counted, one fact a line, in the words every surface uses\n  function impactFacts(i) {\n    const levels = Object.keys(i.labels).map((k) => i.warnings[k] + ' ' + i.labels[k]);\n    return section('What we counted', [\n      el('li', 'row', 'Warnings by level: ' + levels.join(', ')),\n      el('li', 'row', times(i.collisions_settled, 'One collision', 'collisions') + ' settled before either side merged'),\n      el('li', 'row', times(i.overlaps_to_people, 'One overlap', 'overlaps') + ' sent to a person to decide'),\n      el('li', 'row', times(i.claims_made, 'One claim', 'claims') + ' made, and ' + times(i.routed_around, 'one edit', 'edits') + ' routed around a claim'),\n      el('li', 'row', times(i.agents_active, 'One agent', 'agents') + ' active for ' + times(i.agent_minutes, 'one agent-minute', 'agent-minutes') + ', ' + num(i.parallel_agent_minutes) + ' of them with two or more agents at once'),\n    ]);\n  }\n\n  function draw(view) {\n    const nodes = [];\n    nodes.push(el('p', 'space', view.space.name ? 'Space ' + view.space.name : 'Your space'));\n    if (view.view === 'agentmash.impact') {\n      nodes.push(impactLine(view.impact) || el('p', 'summary', 'We could not read what agentmash counted, so the numbers are unknown.'));\n      if (view.impact && view.impact.state === 'ok' && view.impact.form === 'space') nodes.push(impactFacts(view.impact));\n      nodes.push(link({ space: { link: view.space.analytics || view.space.link } }, 'See the analytics on agentmash.dev'));\n      return root.replaceChildren(...nodes);\n    }\n    if (view.state === 'unreachable') {\n      nodes.push(el('p', 'summary', 'We could not reach agentmash, so who is working here is unknown. That is not the same as nobody.'));\n      return root.replaceChildren(...nodes);\n    }\n    if (view.state === 'no_room') {\n      const p = el('p', 'summary', 'This repository is not connected to a space yet. ');\n      p.append(el('code', '', 'npx agentmash init'), document.createTextNode(' connects it, or joins the space a teammate made.'));\n      nodes.push(p);\n      return root.replaceChildren(...nodes);\n    }\n    nodes.push(el('p', 'summary', summary(view)));\n    if (view.people.length) {\n      const items = view.people.map(personItem);\n      if (view.more_people) items.push(el('li', 'row', 'and ' + view.more_people + ' more people'));\n      nodes.push(section('People', items));\n    }\n    if (Array.isArray(view.collisions) && view.collisions.length) {\n      nodes.push(section('Collisions', view.collisions.map((c) => {\n        const li = el('li', 'row');\n        li.append(el('span', 'path bad', c.path), document.createTextNode('  '), document.createTextNode(c.with.length ? 'your change meets ' + and(c.with.map((w) => w + '’s')) + (c.branch ? ' on ' + c.branch : '') : 'changed by more than one person'));\n        return li;\n      })));\n    }\n    if (Array.isArray(view.claims) && view.claims.length) {\n      nodes.push(section('Claims', view.claims.map((c) => {\n        const li = el('li', 'row');\n        c.paths.forEach((p, i) => { if (i) li.append(document.createTextNode(', ')); li.append(el('span', 'path', p)); });\n        li.append(document.createTextNode('  held by ' + c.login + (until(c.until) ? ' ' + until(c.until) : '')));\n        return li;\n      })));\n    }\n    if (view.hot.length) {\n      nodes.push(section('Hot files', view.hot.map((h) => {\n        const li = el('li', 'row');\n        li.append(el('span', 'path', h.path), document.createTextNode(h.by.length ? '  edited by ' + and(h.by) : ''));\n        return li;\n      })));\n    }\n    if (Array.isArray(view.tasks) && view.tasks.length) {\n      nodes.push(section('Tasks in progress', view.tasks.map((t) => el('li', 'row', t.id + '  ' + t.title + (t.assignee ? ' · ' + t.assignee : '')))));\n    }\n    if (view.shared && view.shared !== 'unknown' && view.shared.newest.length) {\n      const items = view.shared.newest.map((s) => {\n        const li = el('li', 'row', s.from + '  ');\n        li.append(el('span', 'path', s.title));\n        return li;\n      });\n      if (view.shared.count > items.length) items.push(el('li', 'row', view.shared.count + (view.shared.more ? ' or more' : '') + ' files in all'));\n      nodes.push(section('Shared with you', items));\n    }\n    const line = impactLine(view.impact);\n    if (line) nodes.push(line);\n    const unknown = ['collisions', 'claims', 'tasks', 'shared'].filter((k) => view[k] === 'unknown').map((k) => (k === 'shared' ? 'files shared with you' : k));\n    if (view.roster === 'activity') nodes.push(el('p', 'note', 'This machine is not signed in, so this shows only whose agents reported work lately. npx agentmash login shows the whole space.'));\n    if (unknown.length) nodes.push(el('p', 'note', 'We could not read the ' + and(unknown) + ' just now, so treat ' + (unknown.length === 1 ? 'it' : 'them') + ' as unknown, which is not the same as none.'));\n    nodes.push(link(view, view.people.some((p) => !p.you) ? 'Open this space on agentmash.dev' : 'Open this space on agentmash.dev to add a teammate'));\n    root.replaceChildren(...nodes);\n  }\n\n  // a result with no view (a host that dropped it, or an older server) shows its text, as every other host does\n  function show(result) {\n    const view = result.structuredContent;\n    if (view && (view.view === 'agentmash.room' || view.view === 'agentmash.impact')) return draw(view);\n    const text = (result.content || []).filter((c) => c && c.type === 'text').map((c) => c.text).join('\\n\\n');\n    root.replaceChildren(el('div', 'text', text || 'agentmash sent nothing to show.'));\n  }\n\n  // a preview with no host (the screenshots): the view handed in, in the theme asked for\n  if (window.__AGENTMASH_PREVIEW__) {\n    applyContext({ theme: window.__AGENTMASH_PREVIEW__.theme });\n    return show(window.__AGENTMASH_PREVIEW__.result);\n  }\n  say('Asking agentmash who is working here.');\n  request('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'agentmash', version: '1' }, appCapabilities: { availableDisplayModes: ['inline'] } })\n    .then((result) => { applyContext((result && result.hostContext) || {}); notify('ui/notifications/initialized', {}); })\n    .catch(() => notify('ui/notifications/initialized', {}));\n})();\n</script>\n</body>\n</html>\n";

const LIMITS = { people: 12, files: 4, claims: 8, collisions: 8, hot: 6, tasks: 6, shared: 3 };
const STATUSES = ['working', 'online', 'idle', 'offline'];
/** The words every surface uses for a warning's level (WARNING_LABELS in server/src/impact-contract.ts). */
const WARNING_LABELS = { active: 'ACTIVE COLLISION', stale: 'STALE READ', parallel: 'PARALLEL EDIT', recent: 'RECENT EDIT', nearby: 'NEARBY EDIT' };

export function drawsApps(capabilities) {
  const ui = capabilities?.extensions?.[EXTENSION];
  return Array.isArray(ui?.mimeTypes) && ui.mimeTypes.includes(MIME);
}

export function withUi(tool) {
  if (!tool || !UI_TOOLS.has(tool.name)) return tool;
  return { ...tool, _meta: { ...(tool._meta ?? {}), ui: { resourceUri: RESOURCE_URI } } };
}

export function resources() {
  return { resources: [{ uri: RESOURCE_URI, name: 'agentmash room', description: 'Who is working where in this space, and what agentmash counted for you', mimeType: MIME }] };
}

export function read(uri) {
  if (uri !== RESOURCE_URI) throw Object.assign(new Error(`no resource ${uri}`), { code: -32002 });
  // no csp: nothing is fetched from anywhere, so the host's strictest default fits; a border reads as a frame
  return { contents: [{ uri: RESOURCE_URI, mimeType: MIME, text: HTML, _meta: { ui: { prefersBorder: false } } }] };
}

export function attach(kind, result, data = {}) {
  try {
    const view = kind === 'impact' ? impactView(data) : roomView(data);
    return { ...result, structuredContent: view };
  } catch {
    // the text is the answer; a view that could not be built only goes missing
    return result;
  }
}

// ── the view's data ────────────────────────────────────────────────────────

const str = (v, max = 200) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const list = (v) => (Array.isArray(v) ? v : []);
const byLogin = (a, b) => a.login.toLowerCase().localeCompare(b.login.toLowerCase());

/** The cabinet's page for the space (its routes are a public contract for the plugins, recon/web-cabinet.md). */
function cabinetLink(server, space) {
  const base = /^https?:\/\//.test(str(server)) ? str(server, 300).replace(/\/+$/, '') : 'https://agentmash.dev';
  const id = str(space?.id, 40);
  return /^sp_[A-Za-z0-9_-]+$/.test(id) ? `${base}/app/s/${id}` : `${base}/app`;
}

/** One agent as the view lists it: its tool, branch and files, never its task. */
const agentOf = (s) => ({ tool: str(s?.agent, 40) || 'agent', branch: str(s?.branch, 120), files: list(s?.files).map((f) => str(f, 300)).filter(Boolean).slice(0, LIMITS.files), more: Math.max(0, list(s?.files).length - LIMITS.files) });

function peopleOf(members, activity) {
  if (members?.ok) {
    return list(members.data?.members)
      .filter((m) => m && typeof m.login === 'string')
      .map((m) => ({
        login: str(m.login, 40),
        name: str(m.display_name, 60),
        you: m.is_you === true,
        status: STATUSES.includes(m.status) ? m.status : 'offline',
        agents: list(m.sessions).filter((s) => s && typeof s === 'object').map(agentOf),
      }));
  }
  if (!activity?.ok) return [];
  // not signed in: whoever's agents reported work, from the room's own sessions, with nothing of who is merely online
  const byDev = new Map();
  for (const s of list(activity.data?.sessions)) {
    if (!s || typeof s.developer !== 'string') continue;
    const person = byDev.get(s.developer) ?? { login: str(s.developer, 40), name: '', you: false, status: 'offline', agents: [] };
    if (!s.ended) person.status = s.presence === 'active' ? 'working' : person.status === 'working' ? 'working' : 'idle';
    person.agents.push(agentOf({ agent: s.agent, branch: s.branch, files: s.files_touched ?? s.files }));
    byDev.set(s.developer, person);
  }
  return [...byDev.values()];
}

/** The impact line's facts: counted numbers only, never an estimate, and a stub said as an example. */
function impactOf(answer) {
  if (!answer?.ok || !answer.data || typeof answer.data !== 'object') return answer ? { state: 'unknown' } : null;
  const a = answer.data;
  const t = a.totals ?? {};
  const n = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
  const warnings = Object.fromEntries(Object.keys(WARNING_LABELS).map((k) => [k, n(t.warnings?.[k])]));
  return {
    state: 'ok',
    form: a.form === 'session' ? 'session' : 'space',
    example: a.source !== 'live',
    window: a.form === 'space' ? { since: str(a.window?.since, 40), until: str(a.window?.until, 40) } : null,
    warnings,
    labels: WARNING_LABELS,
    steered: n(t.steered),
    proceeded: n(t.proceeded),
    pending: n(t.pending),
    collisions_settled: n(t.collisions_settled_before_merge),
    overlaps_to_people: n(t.overlaps_to_people),
    agents_active: n(t.agents_active),
    claims_made: n(t.claims_made),
    routed_around: n(t.routed_around_claims),
    agent_minutes: n(t.agent_minutes),
    parallel_agent_minutes: n(t.parallel_agent_minutes),
  };
}

export function roomView({ members, activity, collided, claims, tasks, shared, impact, space, server } = {}) {
  const reached = Boolean(members?.ok || activity?.ok);
  const why = !reached ? str(activity?.reason || members?.reason, 40) : '';
  const state = reached ? 'ok' : why === 'not_configured' || why === 'disabled' ? 'no_room' : why === 'signed_out' ? 'signed_out' : 'unreachable';
  const people = peopleOf(members, activity);
  const you = people.filter((p) => p.you);
  const ordered = [...you, ...people.filter((p) => !p.you).sort(byLogin)];
  const name = str(members?.data?.label || members?.data?.repo || activity?.data?.label || space?.name, 80);
  return {
    view: 'agentmash.room',
    v: 1,
    state,
    space: { name, link: cabinetLink(server, space) },
    // whether the list of people is the space's own, or only whose agents reported work (not signed in)
    roster: members?.ok ? 'members' : activity?.ok ? 'activity' : 'none',
    people: ordered.slice(0, LIMITS.people),
    more_people: Math.max(0, ordered.length - LIMITS.people),
    claims: claims === undefined ? null : claims?.ok ? list(claims.data?.claims).filter((c) => c && typeof c.developer === 'string').slice(0, LIMITS.claims).map((c) => ({ login: str(c.developer, 40), paths: list(c.paths).map((p) => str(p, 300)).filter(Boolean).slice(0, LIMITS.files), until: str(c.expires_at, 40) })) : 'unknown',
    collisions: collided === undefined ? null : collided?.ok ? list(collided.data?.collisions).filter((c) => c && typeof c.file_path === 'string').slice(0, LIMITS.collisions).map((c) => ({ path: str(c.file_path, 300), with: list(c.theirs).map((t) => str(t?.developer, 40)).filter(Boolean), branch: str(list(c.theirs)[0]?.branch, 120) })) : 'unknown',
    hot: activity?.ok ? list(activity.data?.hot_files).filter((h) => h && typeof h.file_path === 'string' && !h.resolution).slice(0, LIMITS.hot).map((h) => ({ path: str(h.file_path, 300), by: list(h.developers).map((d) => str(d, 40)).filter(Boolean) })) : [],
    tasks: tasks === undefined ? null : tasks?.ok ? list(tasks.data?.tasks).filter((t) => t && typeof t.id === 'string').slice(0, LIMITS.tasks).map((t) => ({ id: str(t.id, 20), title: str(t.title, 160), assignee: str(t.assignee, 40) })) : 'unknown',
    // the newest files teammates shared with the person, and how many there are; null where the server shares none
    shared: shared === undefined ? null : shared?.ok ? { count: shared.data?.count ?? 0, more: shared.data?.more === true, newest: list(shared.data?.newest).slice(0, LIMITS.shared).map((s) => ({ from: str(s?.sender, 40), title: str(s?.title, 80) })) } : 'unknown',
    impact: impactOf(impact),
  };
}

export function impactView({ impact, space, server } = {}) {
  const link = cabinetLink(server, impact?.data?.space ?? space);
  // the cabinet's analytics page for the space, when there is one to name (its routes: /app/s/<space>/<page>)
  const analytics = link.includes('/app/s/') ? `${link}/analytics` : link;
  return { view: 'agentmash.impact', v: 1, state: impact?.ok ? 'ok' : 'unreachable', space: { name: str(impact?.data?.space?.name || space?.name, 80), link, analytics }, impact: impactOf(impact) };
}
