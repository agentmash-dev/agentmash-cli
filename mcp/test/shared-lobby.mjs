// A lobby that keeps shared files as contract.md says a server does, small enough to read: for the tests of the
// share_context and shared_context tools here and of `npx agentmash context` (cli/test/context.test.mjs), and decisions
// for those of review_decisions, decisions and why and of `npx agentmash meetings review`. The real server is held to
// the same page by its own tests, and tools/context-e2e runs the tools against it.

import crypto from 'node:crypto';
import http from 'node:http';

export const REF = 'rm_0123456789';
export const USER = 'amu_machinetokenmachinetokenxx';
export const SPACE = {
  id: 'sp_acmegrowth000000000000',
  name: 'acme growth',
  rooms: [{ room_ref: REF, repo: 'acme/app', you_open: true }],
  members: [
    { login: 'alice', display_name: 'Alice Stone', is_you: true },
    { login: 'bob', display_name: 'Bob Reed', is_you: false },
    { login: 'carol', display_name: null, is_you: false },
    { login: 'dave', display_name: 'Dave Hill', is_you: false },
  ],
};
const SHARED = '/api/v1/lobby/shared-context';
const DECISIONS = '/api/v1/lobby/decisions';

export const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
export const shareId = () => `cx_${crypto.randomBytes(16).toString('base64url')}`;

/** A live share of alice's. */
export function sentShare(overrides = {}, text = '# Pricing rules') {
  const share = {
    id: shareId(),
    title: 'pricing-rules.md',
    summary: 'One plan on the page.',
    version: 1,
    bytes: Buffer.byteLength(text),
    at: '2026-12-26T09:10:00.000Z',
    to: ['bob', 'carol'],
    created_at: '2026-12-26T09:10:00.000Z',
    sha256: sha256(text),
    ...overrides,
  };
  return { people: (Array.isArray(share.to) ? share.to : ['bob', 'carol', 'dave']).map((login) => ({ login, state: 'not_delivered', opened_sessions: 0 })), ...share };
}

/**
 * Starts it. `state` can be changed while it runs: `spaces`, `sent` and `received`, `decisions` (null: the server keeps
 * none), `elsewhere`, live shares of alice's in a space that is not the first, `there`, what is with her in other places,
 * by a space's id or a room's ref, `repos`, her repositories as GET /spaces/repos has them (null: a server without it),
 * `members`, `on` (false: it has no such routes), `source`, `answer[route]`, a `{ status, body }` for a route ('spaces',
 * 'repos', 'members', 'list', 'left', 'read', 'share', 'take-back', 'decisions', 'mute'), or a function that makes one or
 * undefined, and `hold`, a promise a write waits for before it is answered. Decisions add the routes 'decision', 'save',
 * 'cancel', 'reopen' and 'why', and `why`, what POST /why finds.
 */
export async function startSharedLobby(state = {}) {
  const requests = [];
  Object.assign(state, { spaces: [SPACE], sent: [], received: [], there: {}, repos: null, elsewhere: [], decisions: null, on: true, source: 'live', answer: {}, left: [], ...state });
  const refuse = (status, code, error, more = {}) => ({ status, body: { error, code, ...more } });
  const members = () => state.members ?? (state.spaces[0] ?? SPACE).members;
  const place = () => (state.spaces[0] ? { space: state.spaces[0].id, name: state.spaces[0].name } : { room: REF, name: 'acme/app' });
  /** One of the other places something is with alice, by its id (`there`). */
  const otherPlace = (id) => {
    const space = state.spaces.find((s) => s.id === id);
    return space ? { space: id, name: space.name } : { room: id, name: state.repos.find((r) => r.room_ref === id).repo };
  };
  /** Everything teammates shared with alice, each with whether she manages the place it is in. */
  const theirs = () =>
    [state.spaces[0]?.id ?? REF, ...Object.keys(state.there)].flatMap((id, i) => {
      const manages = state.spaces.find((s) => s.id === id)?.you_can_manage ?? state.repos?.find((r) => r.room_ref === id)?.you_can_push;
      return (i === 0 ? state.received : state.there[id]).map((share) => ({ share, manages: manages === true }));
    });

  function share(body) {
    // the newest is the share it goes on with, and the others of its title are taken back in the same write
    const [live, ...others] = state.sent.filter((s) => s.taken_back_at === undefined && s.title.toLowerCase() === body.title.toLowerCase());
    const seen = live ? { id: live.id, version: live.version, to: live.to } : null;
    if (JSON.stringify(seen) !== JSON.stringify(body.expect)) return refuse(409, 'context_changed', 'this share is not what you saw any more: look at it again', { current: live ?? null });
    const newText = body.text !== undefined && sha256(body.text) !== live?.sha256;
    const next = sentShare(
      {
        ...(live ? { id: live.id, version: live.version + (newText ? 1 : 0), created_at: live.created_at, sha256: live.sha256, bytes: live.bytes } : {}),
        ...(newText ? { sha256: sha256(body.text), bytes: Buffer.byteLength(body.text) } : {}),
        title: body.title,
        summary: body.summary,
        to: body.to,
      },
      body.text
    );
    for (const other of others) other.taken_back_at = '2026-12-27T08:30:00.000Z';
    state.sent = [next, ...state.sent.filter((s) => s !== live)];
    const change = !live ? 'created' : newText ? 'version' : JSON.stringify(live.to) !== JSON.stringify(body.to) ? 'audience' : 'details';
    return { status: live ? 200 : 201, body: { place: place(), share: next, change, masked: state.masked ?? 0, source: state.source } };
  }

  /** What alice sees of a decision: everybody's, one that names her, and her own. */
  const hers = (d) => d.to === 'everyone' || d.to.includes('alice') || d.saved_by === 'alice';
  const seen = (id) => (state.decisions ?? []).find((d) => d.id === id && hers(d));
  const noDecision = () => refuse(404, 'decision_not_found', 'no decision of yours has that number here');
  /** Who sees a decision and is there now, and why one that only `reads` see cannot take its place, if somebody would miss it. */
  const audience = (d) => members().map((m) => m.login).filter((login) => d.to === 'everyone' || d.to.includes(login) || d.saved_by === login);
  function tooNarrow(old, reads, more = {}) {
    const missing = audience(old).filter((login) => !reads.includes(login));
    if (missing.length === 0 && old.to !== 'everyone') return null;
    const why = missing.length
      ? `${missing.join(', ')} ${missing.length === 1 ? 'sees' : 'see'} ${old.id} and would not see what took its place`
      : `${old.id} is for everyone, whoever joins later too, and what takes its place would not be`;
    return refuse(409, 'audience_too_narrow', why, { missing, ...more });
  }

  /** What holds in the place of a decision that was replaced, however many came between. */
  function insteadOf(d) {
    const passed = new Set();
    let next = seen(d.cancelled?.replaced_by);
    while (next && next.status !== 'active' && !passed.has(next)) {
      passed.add(next);
      next = seen(next.cancelled.replaced_by);
    }
    return next?.status === 'active' ? next : undefined;
  }

  /** One review, all of it or nothing, with the refusals of the contract in the order a person meets them. */
  function save({ decisions, tasks }) {
    const kept = [];
    for (const [index, one] of decisions.entries()) {
      const item = { list: 'decisions', index };
      const same = state.decisions.find((d) => (d.status === 'active' || insteadOf(d)) && hers(d) && d.quote === one.quote && d.meeting.at === one.meeting.at);
      if (same) return refuse(409, 'decision_exists', `this is ${same.id} already`, { id: same.id, item });
      const reads = [...(one.to === 'everyone' ? members().map((m) => m.login) : one.to), 'alice'];
      for (const id of one.cancels) {
        const old = seen(id);
        if (!old) return noDecision();
        if (old.status !== 'active') return refuse(409, 'decision_changed', `${id} is not active any more: look at it again`, { id, item });
        if (old.meeting.at > one.meeting.at) return refuse(409, 'newer_decision', `${id} was decided after this meeting`, { id, at: old.meeting.at, item });
        const narrow = one.to !== 'everyone' && tooNarrow(old, reads, { item });
        if (narrow) return narrow;
      }
      const { space, room, ...rest } = one;
      kept.push({ id: `D-${20 + kept.length}`, ...rest, status: 'active', saved_by: 'alice', saved_at: '2026-12-27T16:02:00.000Z', cancelled: null, tasks: [], commits: [] });
    }
    for (const [index, { decision }] of tasks.entries()) {
      if (typeof decision !== 'string') continue;
      const item = { list: 'tasks', index };
      if (!seen(decision)) return refuse(404, 'decision_not_found', 'no decision of yours has that number here', { item });
      if (seen(decision).status !== 'active') return refuse(409, 'decision_changed', `${decision} is not active any more: look at it again`, { id: decision, item });
    }
    const made = tasks.map(({ title, login }, index) => ({ place: place(), id: `T-${31 + index}`, title, login }));
    for (const [index, { decision }] of tasks.entries()) {
      const { id, title, login } = made[index];
      if (decision !== null) (typeof decision === 'string' ? seen(decision) : kept[decision]).tasks.push({ id, title, login });
    }
    for (const one of kept) {
      for (const id of one.cancels) Object.assign(seen(id), { status: 'cancelled', cancelled: { at: one.saved_at, by: 'alice', because: null, replaced_by: one.id } });
    }
    state.decisions = [...kept, ...state.decisions];
    return { status: 201, body: { decisions: kept.map((decision) => ({ place: place(), decision })), tasks: made, source: state.source } };
  }

  function decisions(route, id, query, body) {
    if (route === 'why') return { status: 200, body: { ...(state.why ?? { level: 'none', decision: null, task: null, session: null, commit: null }), source: state.source } };
    if (route === 'save') return save(body);
    if (route === 'decisions') {
      const { status = 'active', q, file, limit = 50 } = Object.fromEntries(query);
      const words = (d) => [d.title, d.text, d.quote].join(' ').toLowerCase();
      const items = state.decisions.filter(
        (d) => hers(d) && (status === 'all' || d.status === status) && (!q || q.toLowerCase().split(' ').every((word) => words(d).includes(word))) && (!file || d.files.some((f) => f.path === file))
      );
      return { status: 200, body: { place: place(), members: members(), items: items.slice(0, Number(limit)), next: items.length > limit ? 'more' : null, source: state.source } };
    }
    const found = seen(id);
    if (!found) return noDecision();
    const instead = found.status === 'active' ? null : insteadOf(found);
    if (route === 'cancel' && found.status === 'active') Object.assign(found, { status: 'cancelled', cancelled: { at: '2026-12-28T09:00:00.000Z', by: 'alice', because: null, replaced_by: null } });
    if (route === 'reopen' && found.status === 'cancelled') {
      if (![found.saved_by, found.cancelled.by].includes('alice')) return refuse(403, 'not_author', 'only whoever saved or cancelled a decision can reopen it');
      if (instead) {
        if (!body.replacement) return refuse(409, 'replacement_needed', 'another decision took its place: say whether that one stays (keep) or goes (cancel)', { id: instead.id });
        const narrow = body.replacement === 'cancel' && found.to !== 'everyone' && tooNarrow(instead, audience(found));
        if (narrow) return narrow;
        if (body.replacement === 'cancel') Object.assign(instead, { status: 'cancelled', cancelled: { at: '2026-12-28T09:00:00.000Z', by: 'alice', because: null, replaced_by: id } });
      }
      Object.assign(found, { status: 'active', cancelled: null });
    }
    return { status: 200, body: { place: place(), decision: found, source: state.source } };
  }

  function answer(method, url, body) {
    const { pathname, searchParams } = url;
    const [, decision, action] = new RegExp(`^${DECISIONS}/([^/]+)(?:/(cancel|reopen))?$`).exec(pathname) ?? [];
    const id = pathname.startsWith(`${SHARED}/`) ? decodeURIComponent(pathname.slice(SHARED.length + 1)) : null;
    const route =
      pathname === '/api/v1/lobby/spaces' ? 'spaces'
      : pathname === '/api/v1/lobby/spaces/repos' ? 'repos'
      : pathname === '/api/v1/lobby/members' ? 'members'
      : pathname === DECISIONS ? (method === 'POST' ? 'save' : 'decisions')
      : decision ? (method === 'GET' ? 'decision' : (action ?? (decision === 'why' ? 'why' : null)))
      : id?.startsWith('mutes/') ? 'mute'
      : id !== null ? (method === 'DELETE' ? 'take-back' : 'read')
      : pathname !== SHARED ? null
      : method === 'POST' ? 'share'
      : searchParams.has('left') ? 'left'
      : 'list';
    const given = typeof state.answer[route] === 'function' ? state.answer[route](body, searchParams) : state.answer[route];
    if (given) return given;
    if (route === 'spaces') return { status: 200, body: { you: 'alice', spaces: state.spaces } };
    if (route === 'repos' && state.repos) return { status: 200, body: { you: 'alice', repos: state.repos } };
    // this one leaves a line in an audit others can read: `audited` below, and nothing here may ask it
    if (route === 'members') return { status: 200, body: { you: 'alice', members: members() } };
    const decided = pathname.startsWith(DECISIONS);
    if (route === null || route === 'repos' || (decided ? state.decisions === null : !state.on)) return refuse(404, 'not_found', 'no such route');
    if (decided) return decisions(route, decision && decodeURIComponent(decision), searchParams, body);
    if (route === 'list') {
      const list = searchParams.get('list');
      const other = [searchParams.get('space'), searchParams.get('room')].find((id) => id !== null && Object.hasOwn(state.there, id));
      const received = other === undefined ? state.received : state.there[other];
      const sent = other === undefined ? state.sent : [];
      const page = (items) => ({ items: items.slice(0, Number(searchParams.get('limit') ?? 50)), next: null });
      return {
        status: 200,
        body: {
          place: other === undefined ? place() : otherPlace(other),
          members: members(),
          ...(list !== 'received' ? { sent: page(sent) } : {}),
          ...(list !== 'sent' ? { received: page(received) } : {}),
          source: state.source,
        },
      };
    }
    if (route === 'left') return { status: 200, body: { left: state.left, source: state.source } };
    if (route === 'share') return share(body);
    if (route === 'mute') {
      const at = body.muted ? '2026-12-26T12:00:00.000Z' : null;
      return { status: 200, body: { login: id.slice('mutes/'.length), muted: body.muted, at, source: state.source } };
    }
    if (route === 'take-back') {
      const own = [...state.sent, ...state.elsewhere, ...state.left].find((s) => s.id === id);
      const of = own ? null : theirs().find(({ share }) => share.id === id);
      const found = own ?? of?.share;
      if (!found) return refuse(404, 'context_not_found', 'no shared file of yours has that id');
      if (of && !(found.to === 'everyone' && of.manages)) return refuse(403, 'not_sender', 'only the person who shared this file can take it back');
      found.taken_back_at ??= '2026-12-27T08:30:00.000Z';
      return { status: 200, body: { id, taken_back_at: found.taken_back_at, source: state.source } };
    }
    // their own too, wherever they still are
    const own = [...state.sent, ...state.elsewhere].find((s) => s.id === id);
    const found = own ? { ...own, sender: 'alice', text: 'the text' } : theirs().find(({ share }) => share.id === id)?.share;
    if (!found) return refuse(404, 'context_not_found', 'no shared file of yours has that id');
    if (found.taken_back_at) {
      return refuse(410, 'context_taken_back', 'this shared file was taken back', { title: found.title, sender: found.sender, taken_back_at: found.taken_back_at });
    }
    return { status: 200, body: { share: found, source: state.source } };
  }

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', async () => {
      const url = new URL(req.url, 'http://localhost');
      const body = raw ? JSON.parse(raw) : undefined;
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), room: req.headers['x-agentmash-room'], headers: req.headers, body });
      if (req.method !== 'GET' && state.hold) await state.hold;
      const { status, body: answered } = answer(req.method, url, body);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answered));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    requests,
    /** What was asked that writes: a test that nothing went holds this to []. */
    writes: () => requests.filter((r) => r.method !== 'GET'),
    /** What was asked that leaves a line in an audit. */
    audited: () => requests.filter((r) => r.path === '/api/v1/lobby/members'),
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections?.();
      }),
  };
}
