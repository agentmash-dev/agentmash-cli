// How the mod reaches agentmash: the sign-in `npx agentmash login` already
// keeps, the room this checkout is connected to, and the few routes it reads.
//
// Nothing here touches `$`. register.mjs hands it an `io` made of the mods API
// ({ read, fetch }), so the same code runs in Claude Code and under node's own
// test runner with fixtures, and no number the mod shows can come from
// anywhere but the server's answer.
//
//   io.read(path)          -> the file's text, or null when it cannot be read
//   io.fetch(url, init)    -> { status, ok, text }, with status 0 for no answer
//                             (refused, timed out); never throws
//
// Every answer is one of these kinds, so a drawing never has to guess:
//   ok             the server answered and `data` holds what it said
//   signed_out     this machine never ran `npx agentmash login`
//   not_connected  this checkout has no room on the server we are signed in to
//   paused         the server wants the sign-in renewed (reauth)
//   unreachable    no answer in time, or an answer that was not JSON
// "unreachable" and an empty room are never the same thing: an empty room is
// an `ok` answer with nobody else in it.

/** How long one request may take before the mod says it could not reach agentmash. */
export const REQUEST_TIMEOUT_MS = 4000;

const trimSlash = (url) => String(url || '').replace(/\/+$/, '');

function parse(text) {
  if (typeof text !== 'string' || !text) return null;
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/** This machine's sign-in, as hooks/lib.mjs reads it (readUserLogin): { url, token, login } or null. */
export async function readSignIn(io, agentmashHome) {
  const parsed = parse(await io.read(`${agentmashHome}/.agentmash/user.json`));
  if (typeof parsed?.token !== 'string' || !parsed.token.startsWith('amu_') || typeof parsed.url !== 'string') return null;
  return { url: trimSlash(parsed.url), token: parsed.token, login: String(parsed.login || '') };
}

/** owner/name of a GitHub remote URL, lowercased (githubRepoFromUrl in hooks/lib.mjs), or null. */
export function githubRepoFromUrl(url) {
  const text = String(url || '').trim();
  const m =
    text.match(/^(?:https?|git|ssh):\/\/(?:[^@/\s]+@)?(?:www\.|ssh\.)?github\.com(?::\d{1,5})?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i) ??
    text.match(/^(?:[\w.-]+@)?(?:ssh\.)?github\.com:\/?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/** Each remote's first url in a git config's text, by remote name. */
export function remotesOf(configText) {
  const urls = new Map();
  let current = null;
  for (const line of String(configText || '').split(/\r?\n/)) {
    const section = line.match(/^\s*\[\s*remote\s+"([^"]+)"\s*\]/);
    if (section) {
      current = section[1];
      continue;
    }
    if (/^\s*\[/.test(line)) {
      current = null;
      continue;
    }
    const url = current && line.match(/^\s*url\s*=\s*(.+?)\s*$/);
    if (url && !urls.has(current)) urls.set(current, url[1]);
  }
  return urls;
}

const parent = (dir) => {
  const up = dir.replace(/[\\/]+[^\\/]+[\\/]*$/, '');
  return up && up !== dir ? up : null;
};

/**
 * The checkout `cwd` is in, read the way hooks/lib.mjs reads it (gitCheckout
 * and repoSlug), without starting git: { top, repo } where `repo` is the
 * GitHub owner/name of its origin (or its only GitHub remote), or null.
 */
export async function findCheckout(io, cwd) {
  let dir = String(cwd || '').replace(/[\\/]+$/, '');
  for (let i = 0; dir && i < 40; i++, dir = parent(dir)) {
    let config = await io.read(`${dir}/.git/config`);
    if (config === null) {
      // a worktree or a submodule: .git is a file naming the real git directory, whose shared config holds the remotes
      const pointer = (await io.read(`${dir}/.git`))?.match(/^gitdir:\s*(.+?)\s*$/m)?.[1];
      if (pointer) {
        const gitDir = /^([A-Za-z]:)?[\\/]/.test(pointer) ? pointer : `${dir}/${pointer}`;
        const common = (await io.read(`${gitDir}/commondir`))?.trim();
        const shared = common ? (/^([A-Za-z]:)?[\\/]/.test(common) ? common : `${gitDir}/${common}`) : gitDir;
        config = (await io.read(`${shared}/config`)) ?? '';
      }
    }
    if (config !== null) {
      const remotes = remotesOf(config);
      const github = [...remotes].map(([name, url]) => [name, githubRepoFromUrl(url)]).filter(([, repo]) => repo);
      const origin = github.find(([name]) => name === 'origin');
      return { top: dir, repo: origin ? origin[1] : github.length === 1 ? github[0][1] : null };
    }
  }
  return null;
}

/**
 * The room this checkout reports to, as the hooks find it (resolveConfig in
 * hooks/lib.mjs): a repository's own install names its room's ref when it is
 * on the server this machine signed in to; otherwise the lookup the hooks
 * remember in ~/.agentmash/rooms.json, and only when that has nothing, one
 * GET /api/lookup of our own. The mod writes no cache: that file is the
 * hooks', and they ask again on their own schedule.
 */
export async function findRoom(io, { agentmashHome, signIn, checkout }) {
  if (!checkout) return { kind: 'not_connected', why: 'no-checkout' };
  const own = parse(await io.read(`${checkout.top}/.claude/agentmash/config.json`));
  if (own && typeof own.room_ref === 'string' && own.room_ref.startsWith('rm_') && trimSlash(own.url).toLowerCase() === signIn.url.toLowerCase()) {
    return { kind: 'ok', ref: own.room_ref, repo: checkout.repo };
  }
  if (!checkout.repo) return { kind: 'not_connected', why: 'no-github-remote' };
  const remembered = parse(await io.read(`${agentmashHome}/.agentmash/rooms.json`))?.[`${signIn.url}|${checkout.repo}`];
  if (typeof remembered?.ref === 'string') return { kind: 'ok', ref: remembered.ref, repo: checkout.repo };
  const res = await io.fetch(`${signIn.url}/api/lookup?repo=${encodeURIComponent(checkout.repo)}`, {
    headers: { 'x-agentmash-user': signIn.token, 'x-agentmash-room': '' },
  });
  const json = parse(res.text);
  if (res.status === 200 && typeof json?.room_ref === 'string') return { kind: 'ok', ref: json.room_ref, repo: checkout.repo };
  if (res.status === 401 && json?.code === 'reauth') return { kind: 'paused', repo: checkout.repo };
  if (res.status === 0 || (res.status >= 500 && res.status < 600) || (res.ok && json === null)) return { kind: 'unreachable' };
  return { kind: 'not_connected', why: 'not-connected', repo: checkout.repo };
}

/**
 * Everything the mod needs to ask the server, worked out once and again when
 * something may have changed (a sign-in, a new folder): { kind, url, token,
 * login, ref, repo }. Never throws.
 */
export async function connect(io, { agentmashHome, cwd }) {
  try {
    const signIn = await readSignIn(io, agentmashHome);
    if (!signIn) return { kind: 'signed_out' };
    const checkout = await findCheckout(io, cwd);
    const room = await findRoom(io, { agentmashHome, signIn, checkout });
    return { ...room, top: checkout?.top ?? null, url: signIn.url, token: signIn.token, login: signIn.login };
  } catch {
    return { kind: 'unreachable' };
  }
}

/** Headers for a person's lobby route: the room by its ref, beside this machine's sign-in (request in hooks/lib.mjs). */
const lobbyHeaders = (conn) => ({ 'content-type': 'application/json', 'x-agentmash-room': conn.ref, 'x-agentmash-user': conn.token });

/** One answer of the server as the mod keeps it: { kind: 'ok', data, at } or { kind, status, at }. */
function answer(res, now) {
  const json = parse(res.text);
  if (res.status === 0) return { kind: 'unreachable', at: now };
  if (res.status === 401 && json?.code === 'reauth') return { kind: 'paused', status: 401, at: now };
  if (res.ok && json !== null) return { kind: 'ok', data: json, at: now };
  if (res.status >= 500) return { kind: 'unreachable', status: res.status, at: now };
  return { kind: 'refused', status: res.status, code: json?.code ?? null, at: now };
}

/**
 * The room right now (GET /api/v1/lobby, what the lobby stream sends first):
 * developers, sessions, activity, claims and the inbox counts. The stream
 * itself never ends, and `$.http.fetch` answers only once a body is read, so
 * the mod asks for this snapshot on a timer instead.
 */
export async function fetchLobby(io, conn, { minutes = 60, now = 0 } = {}) {
  if (conn.kind !== 'ok') return { kind: conn.kind, at: now };
  return answer(await io.fetch(`${conn.url}/api/v1/lobby?minutes=${minutes}`, { headers: lobbyHeaders(conn) }), now);
}

/**
 * This person's spaces (GET /api/v1/lobby/spaces), and of them the one holding
 * this room as a room they open, as the task tools find it (taskPlace in
 * hooks/mcp_server.mjs): { kind: 'ok', space } or another kind.
 */
export async function fetchSpace(io, conn, { now = 0 } = {}) {
  if (conn.kind !== 'ok') return { kind: conn.kind, at: now };
  const got = answer(await io.fetch(`${conn.url}/api/v1/lobby/spaces`, { headers: lobbyHeaders(conn) }), now);
  if (got.kind !== 'ok') return got;
  const spaces = Array.isArray(got.data?.spaces) ? got.data.spaces : [];
  const space = spaces.find((s) => typeof s?.id === 'string' && Array.isArray(s.rooms) && s.rooms.some((r) => r?.room_ref === conn.ref && r.you_open === true));
  return space ? { kind: 'ok', space: { id: space.id, name: String(space.name ?? '') }, at: now } : { kind: 'no_space', at: now };
}

/**
 * Impact as the server counts it (GET /api/v1/lobby/impact, the surfaces
 * contract): `{ session }` for this conversation's receipt, `{ space }` for the
 * pane's week. A 404 means this server counts no impact, which the mod shows
 * as nothing at all; `source: "stub"` in an answer is an example, never counted.
 */
export async function fetchImpact(io, conn, { session, space, now = 0 } = {}) {
  if (conn.kind === 'signed_out') return { kind: 'signed_out', at: now };
  if (!conn.token) return { kind: 'signed_out', at: now };
  const query = session ? `session=${encodeURIComponent(session)}` : `space=${encodeURIComponent(space)}`;
  const got = answer(await io.fetch(`${conn.url}/api/v1/lobby/impact?${query}`, { headers: { authorization: `Bearer ${conn.token}` } }), now);
  if (got.kind === 'refused' && got.status === 404 && got.code !== 'session_not_found' && got.code !== 'space_not_found') return { kind: 'not_counted', at: now };
  if (got.kind === 'refused' && got.status === 404) return { kind: 'nothing_yet', at: now };
  return got;
}

/** Shared files the pane names; the rest are counted. */
const SHARED_NAMED = 3;

/**
 * What teammates shared with this person here (GET /api/v1/lobby/shared-context,
 * docs/plans/context/contract.md): { kind: 'ok', newest: [{ title, sender }],
 * count, more }, `more` for a list longer than one page. What was taken back
 * and what a muted person sent is not in it. A server that shares no files, and
 * one that only answers with examples, is `none`, which the pane shows as
 * nothing at all. Asking opens no file: only its text does that.
 */
export async function fetchShared(io, conn, { now = 0 } = {}) {
  if (conn.kind !== 'ok') return { kind: conn.kind, at: now };
  const query = `room=${encodeURIComponent(conn.ref)}&list=received&limit=100`;
  const got = answer(await io.fetch(`${conn.url}/api/v1/lobby/shared-context?${query}`, { headers: lobbyHeaders(conn) }), now);
  if (got.kind === 'refused' && got.status === 404) return { kind: 'none', at: now };
  if (got.kind !== 'ok') return got;
  if (got.data.source !== 'live') return { kind: 'none', at: now };
  const items = (Array.isArray(got.data.received?.items) ? got.data.received.items : []).filter(
    (s) => typeof s?.title === 'string' && typeof s.sender === 'string' && s.taken_back_at === undefined && s.muted !== true
  );
  const newest = items.slice(0, SHARED_NAMED).map(({ title, sender }) => ({ title, sender }));
  return { kind: 'ok', newest, count: items.length, more: typeof got.data.received?.next === 'string', at: now };
}

/**
 * Sends the person's question to a teammate's agent through the inbox, as
 * ask_teammate does: a suggestion that only reads, which the teammate accepts
 * by hand before anything runs. Only ever called from a button the person
 * pressed. { kind: 'ok' } or another kind.
 */
export async function sendAsk(io, conn, { to, body, now = 0 }) {
  if (conn.kind !== 'ok') return { kind: conn.kind, at: now };
  const res = await io.fetch(`${conn.url}/api/v1/lobby/inbox`, {
    method: 'POST',
    headers: lobbyHeaders(conn),
    body: JSON.stringify({ to: { user: to, session_id: null }, body, mode: 'suggest', scope: 'read_only' }),
  });
  return answer(res, now);
}
