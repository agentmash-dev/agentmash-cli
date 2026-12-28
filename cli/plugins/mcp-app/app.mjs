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
const HTML = __ROOM_HTML__;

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
