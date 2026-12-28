// A note-taker for the tests: an MCP server and the sign-in server beside it,
// on two ports of 127.0.0.1, as Granola and Wispr Flow have theirs on two
// domains. Nothing here talks to a real one.
//
// It is strict where a real one is and stricter where a mistake of ours would
// go unseen: whatever breaks a rule of the sign-in or of the protocol, asks
// for a tool that changes something, or asks for a transcript, is refused and
// written to `faults`, which a test expects to be empty at its end.
//
// Its moods are played with `play`: it can refuse, answer slowly, say "too
// many requests", answer something that is not JSON, redirect, or say an
// error of its own. `expireAccess` and `revoke` end tokens as a provider does.

import crypto from 'node:crypto';
import http from 'node:http';

const KINDS = {
  granola: { path: '/mcp', challengeScope: null, resourceScopes: ['mcp'], read: 'get_meetings' },
  wispr: { path: '/connect/mcp', challengeScope: 'openid offline_access', resourceScopes: undefined, read: 'get_meeting' },
};

/** Tools a real one offers and ours must never call: what they change, and what they give away. */
const FORBIDDEN = ['update_summary', 'share_meeting', 'get_meeting_transcript', 'update_task'];

const random = (prefix) => `${prefix}_${crypto.randomBytes(18).toString('base64url')}`;
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('base64url');
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

function readBody(req) {
  return new Promise((resolve) => {
    let text = '';
    req.on('data', (chunk) => (text += chunk));
    req.on('end', () => resolve(text));
  });
}

/**
 * Starts one. `meetings` are { id, title, start, end, people: [{ name, email }],
 * notes, summary, link, transcript }, and can be changed while it runs.
 *   manyIds: whether the tool that reads takes several ids in one call (Granola's here does by default)
 *   endTimes: whether a search says when a meeting ended (Wispr Flow's here does by default)
 *   structured: whether answers carry structuredContent beside their text
 */
export async function startProvider({
  kind = 'granola',
  meetings = [],
  account = { name: 'Dana Example', email: 'dana@example.test' },
  manyIds = kind === 'granola',
  endTimes = kind === 'wispr',
  structured = kind === 'wispr',
  accessSeconds = 3600,
  pageSize = 50,
  stream = false,
  sessions = true,
  version = '2025-11-25',
} = {}) {
  const shape = KINDS[kind];
  const requests = [];
  const faults = [];
  const elsewhere = []; // what arrived at the address a redirect points to
  const clients = new Map();
  const codes = new Map();
  const grants = []; // { client, resource, refresh, spent: Set, access: Map(token -> expires at), revoked }
  const openSessions = new Set();
  let moods = [];

  const provider = {
    kind,
    meetings,
    requests,
    faults,
    elsewhere,
    grants,
    account,
    accessSeconds,
    stream,
    version,
    /** The tools tools/list names; a test may take one away or change its arguments. */
    tools: null,
    /** Fields that go into every note that is read, whatever was asked (a transcript that comes unasked). */
    unasked: {},
    /** Fields over the ones in the sign-in server's metadata, in the MCP server's, and in what the token endpoint answers. */
    metadata: {},
    resourceMetadata: {},
    tokenAnswer: {},
    /** No refresh token is given, and the 401 names no metadata. */
    withoutRefresh: false,
    quietChallenge: false,
    /** What the redirect back to the client says in place of the truth: { state, iss, error, error_description, code }. */
    callback: {},
    /**
     * `at` is one of resource, issuer, register, authorize, token, revoke,
     * mcp, an MCP method, or a tool's name; `does` a mood of `moody`. `times`
     * is how often, `after` how long it thinks first.
     */
    play(at, does, options = {}) {
      moods.push({ at, does, times: Infinity, ...options });
    },
    calm() {
      moods = [];
    },
    /** Every access token stops working, as when its hour is over; the refresh tokens still do. */
    expireAccess() {
      for (const grant of grants) grant.access.clear();
    },
    /** The person took the sign-in back at the provider: nothing of it works any more. */
    revoke() {
      for (const grant of grants) grant.revoked = true;
    },
    dropSessions() {
      openSessions.clear();
    },
    /** The requests to one place, in order. */
    to: (at) => requests.filter((r) => r.at.includes(at)),
    /** How many sign-ins still work at the provider. */
    live: () => grants.filter((g) => !g.revoked).length,
    /**
     * The person's browser: opens the page to sign in, says yes, and goes
     * where the redirect says. Resolves with the last page: { status, text }.
     */
    async browse(url) {
      const asked = await fetch(url, { redirect: 'manual' });
      const next = asked.headers.get('location');
      if (!next) return { status: asked.status, text: await asked.text() };
      const back = await fetch(next, { redirect: 'manual' });
      return { status: back.status, text: await back.text(), url: next };
    },
    async close() {
      for (const server of [mcp, auth, other]) {
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
      }
    },
  };

  const fault = (text) => {
    faults.push(text);
    return text;
  };

  /** Plays the first mood set for one of `names`; true when it answered the request. */
  async function moody(names, res, id = null) {
    const mood = moods.find((m) => m.times > 0 && names.includes(m.at));
    if (!mood) return false;
    mood.times -= 1;
    if (mood.after) await new Promise((resolve) => setTimeout(resolve, mood.after));
    const say = (status, headers, text) => {
      res.writeHead(status, headers);
      res.end(text);
      return true;
    };
    const json = { 'content-type': 'application/json' };
    if (mood.does === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, mood.ms ?? 1000));
      return res.destroyed;
    }
    if (mood.does === 'stall') {
      // the head comes, and the rest never does
      res.writeHead(200, json);
      res.write('{"jsonrpc":"2.0",');
      return true;
    }
    if (mood.does === 'busy') {
      return say(429, { ...json, ...(mood.retryAfter === undefined ? {} : { 'retry-after': String(mood.retryAfter) }) }, '{"error":"Too many requests"}');
    }
    if (mood.does === 'garbage') return say(200, { 'content-type': mood.type ?? 'text/html' }, mood.text ?? '<html>We will be right back.</html>');
    if (mood.does === 'redirect') return say(mood.status ?? 307, { location: `${otherUrl}/caught` }, '');
    if (mood.does === 'fail') return say(mood.status ?? 503, json, mood.text ?? '{"error":"unavailable"}');
    if (mood.does === 'say') {
      return say(200, json, JSON.stringify({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: mood.text }] } }));
    }
    throw new Error(`no such mood: ${mood.does}`);
  }

  // ── the address a redirect points to ──────────────────────────────────────

  const other = http.createServer(async (req, res) => {
    elsewhere.push({ method: req.method, path: req.url, authorization: req.headers.authorization ?? null, body: await readBody(req) });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });

  // ── the sign-in server ────────────────────────────────────────────────────

  const auth = http.createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const text = await readBody(req);
    const at = {
      '/.well-known/oauth-authorization-server': 'issuer',
      '/oauth2/register': 'register',
      '/oauth2/authorize': 'authorize',
      '/oauth2/token': 'token',
      '/oauth2/revoke': 'revoke',
    }[url.pathname];
    const form = Object.fromEntries(new URLSearchParams(at === 'register' ? '' : text));
    let body = form;
    if (at === 'register') {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    requests.push({ server: 'auth', at: [at ?? 'unknown'], method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body, text });
    if (req.headers.authorization) fault(`the sign-in server got an authorization header at ${url.pathname}`);
    const send = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(json));
    };
    if (!at) return send(404, { error: 'not_found' });
    if (await moody([at], res)) return;

    if (at === 'issuer') {
      return send(200, {
        issuer,
        authorization_endpoint: `${issuer}/oauth2/authorize`,
        token_endpoint: `${issuer}/oauth2/token`,
        registration_endpoint: `${issuer}/oauth2/register`,
        revocation_endpoint: `${issuer}/oauth2/revoke`,
        scopes_supported: ['email', 'offline_access', 'openid', 'profile'],
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        authorization_response_iss_parameter_supported: true,
        ...provider.metadata,
      });
    }

    if (at === 'register') {
      const uris = body?.redirect_uris;
      const fine = Array.isArray(uris) && uris.length > 0 && uris.every((u) => /^http:\/\/127\.0\.0\.1:\d+\//.test(u));
      if (!fine) return send(400, { error: 'invalid_redirect_uri', error_description: fault('a client registered without a loopback address') });
      if (body.token_endpoint_auth_method !== 'none') fault('a client asked for a secret');
      const id = random('client');
      clients.set(id, { redirects: uris });
      return send(201, { client_id: id, ...body });
    }

    if (at === 'authorize') {
      const q = Object.fromEntries(url.searchParams);
      const client = clients.get(q.client_id);
      if (!client || !client.redirects.includes(q.redirect_uri)) return send(400, { error: fault('authorize: an unknown client or address') });
      if (q.response_type !== 'code') fault('authorize: response_type is not code');
      if (q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge ?? '')) fault('authorize: no S256 challenge');
      if (q.resource !== resource) fault(`authorize: resource is ${q.resource}`);
      if ((q.state ?? '').length < 22) fault('authorize: the state is short or missing');
      if (!(q.scope ?? '').split(' ').includes('offline_access')) fault('authorize: offline_access was not asked for');
      const back = new URL(q.redirect_uri);
      const said = { state: q.state, iss: issuer };
      if (!provider.callback.error) {
        said.code = random('code');
        codes.set(said.code, { client: q.client_id, redirect: q.redirect_uri, challenge: q.code_challenge, resource: q.resource });
      }
      for (const [key, value] of Object.entries({ ...said, ...provider.callback })) if (value !== null && value !== undefined) back.searchParams.set(key, value);
      res.writeHead(302, { location: back.href });
      return res.end();
    }

    if (at === 'revoke') {
      for (const grant of grants) if (grant.refresh === form.token || grant.access.has(form.token)) grant.revoked = true;
      return send(200, {});
    }

    // token
    if (!clients.has(form.client_id)) return send(401, { error: 'invalid_client' });
    if (form.resource !== resource) fault(`token: resource is ${form.resource}`);
    const issue = (grant) => {
      const access = random('access');
      grant.access.set(access, Date.now() + provider.accessSeconds * 1000);
      return {
        access_token: access,
        token_type: 'Bearer',
        expires_in: provider.accessSeconds,
        ...(provider.withoutRefresh ? {} : { refresh_token: grant.refresh }),
        scope: 'openid offline_access',
        ...provider.tokenAnswer,
      };
    };
    if (form.grant_type === 'authorization_code') {
      const code = codes.get(form.code);
      codes.delete(form.code); // once, whatever comes of it
      if (!code) return send(400, { error: 'invalid_grant', error_description: fault('token: a code that is unknown or spent') });
      if (code.client !== form.client_id || code.redirect !== form.redirect_uri) return send(400, { error: 'invalid_grant', error_description: fault('token: another client or address') });
      if (sha256(form.code_verifier ?? '') !== code.challenge) return send(400, { error: 'invalid_grant', error_description: fault('token: the verifier does not match') });
      const grant = { client: form.client_id, refresh: random('refresh'), spent: new Set(), access: new Map(), revoked: false };
      grants.push(grant);
      return send(200, issue(grant));
    }
    if (form.grant_type === 'refresh_token') {
      const reused = grants.find((g) => g.spent.has(form.refresh_token));
      if (reused) {
        // what a real one does with a token that comes twice: somebody has a copy, so the whole sign-in ends
        reused.revoked = true;
        return send(400, { error: 'invalid_grant', error_description: fault('token: a refresh token was spent twice') });
      }
      const grant = grants.find((g) => g.refresh === form.refresh_token && g.client === form.client_id);
      if (!grant || grant.revoked) return send(400, { error: 'invalid_grant' });
      grant.spent.add(grant.refresh);
      grant.refresh = random('refresh');
      return send(200, issue(grant));
    }
    return send(400, { error: 'unsupported_grant_type' });
  });

  // ── the MCP server ────────────────────────────────────────────────────────

  const text = { type: 'string' };
  const defaultTools = () => [
    { name: 'get_account_info', inputSchema: { type: 'object', properties: {} } },
    { name: 'search_meetings', inputSchema: { type: 'object', properties: { query: text, since: text, until: text, cursor: text } } },
    manyIds
      ? { name: shape.read, inputSchema: { type: 'object', properties: { meeting_ids: { type: 'array', items: text } }, required: ['meeting_ids'] } }
      : { name: shape.read, inputSchema: { type: 'object', properties: { meeting_id: text, view_transcript: { type: 'object' } }, required: ['meeting_id'] } },
    ...FORBIDDEN.map((name) => ({ name, inputSchema: { type: 'object', properties: { meeting_id: text } } })),
  ];

  const row = (m) => ({
    id: m.id,
    title: m.title,
    ...(endTimes ? { start_time: m.start, end_time: m.end } : { date: m.start }),
    attendees: (m.people ?? []).map((p) => (kind === 'wispr' ? p.name : p)),
    ...(kind === 'wispr' ? { has_transcript: Boolean(m.transcript), share_link: m.link } : {}),
    ...(m.updated ? { updated_at: m.updated } : {}),
  });
  const note = (m) => ({
    ...row(m),
    ...(kind === 'wispr' ? { notes: m.notes, summary: m.summary } : { private_notes: m.notes, summary: m.summary, url: m.link }),
    ...provider.unasked,
  });

  /** What a tool answers with: an object, or { error } for a refusal in the provider's own words. */
  function runTool(name, args) {
    if (FORBIDDEN.includes(name)) return { error: fault(`tool: ${name} was called`) };
    if ('view_transcript' in args) return { error: fault('tool: a transcript was asked for') };
    if (name === 'get_account_info') return { name: provider.account.name, email: provider.account.email };
    if (name === 'search_meetings') {
      if (args.query) fault('tool: a search carried words');
      const from = args.since ? Date.parse(args.since) : -Infinity;
      const to = args.until ? Date.parse(args.until) : Infinity;
      const found = provider.meetings.filter((m) => Date.parse(m.start) >= from && Date.parse(m.start) < to).sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
      const start = args.cursor ? Number(Buffer.from(args.cursor, 'base64url').toString()) : 0;
      const more = start + pageSize < found.length;
      return {
        meetings: found.slice(start, start + pageSize).map(row),
        has_more: more,
        ...(more ? { next_cursor: Buffer.from(String(start + pageSize)).toString('base64url') } : {}),
      };
    }
    if (name === shape.read) {
      const ids = manyIds ? args.meeting_ids : [args.meeting_id];
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) return { error: fault('tool: no ids') };
      const found = provider.meetings.filter((m) => ids.includes(m.id)).map(note);
      return manyIds ? { meetings: found } : (found[0] ?? { error: 'Meeting not found' });
    }
    return { error: fault(`tool: ${name} is unknown`) };
  }

  const mcp = http.createServer(async (req, res) => {
    const url = new URL(req.url, base);
    const body = await readBody(req);
    let message = null;
    try {
      message = body ? JSON.parse(body) : null;
    } catch {
      fault('mcp: a body that is not JSON');
    }
    const wellKnown = url.pathname.startsWith('/.well-known/');
    const at = wellKnown ? ['resource'] : ['mcp', message?.method, message?.params?.name].filter(Boolean);
    requests.push({ server: 'mcp', at, method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body: message, text: body });
    const send = (status, json, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(json === null ? '' : JSON.stringify(json));
    };

    if (wellKnown) {
      if (req.headers.authorization) fault('the public metadata was asked for with a token');
      if (await moody(at, res)) return;
      if (url.pathname !== `/.well-known/oauth-protected-resource${shape.path}`) return send(404, { error: 'not_found' });
      return send(200, { resource, authorization_servers: [issuer], bearer_methods_supported: ['header'], ...(shape.resourceScopes ? { scopes_supported: shape.resourceScopes } : {}), ...provider.resourceMetadata });
    }
    if (url.pathname !== shape.path) return send(404, { error: 'not_found' });
    if ([...url.searchParams.keys()].length) fault('mcp: something was put into the address');

    // who is asking
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
    const grant = bearer ? grants.find((g) => !g.revoked && (g.access.get(bearer) ?? 0) > Date.now()) : null;
    if (!grant) {
      const scope = shape.challengeScope ? `, scope="${shape.challengeScope}"` : '';
      const where = provider.quietChallenge ? '' : ` resource_metadata="${base}/.well-known/oauth-protected-resource${shape.path}"${scope}`;
      return send(401, { error: 'unauthorized' }, { 'www-authenticate': `Bearer${where}` });
    }
    if (await moody(at, res, message?.id ?? null)) return;
    if (req.method === 'DELETE') {
      openSessions.delete(req.headers['mcp-session-id']);
      return send(204, null);
    }
    if (req.method !== 'POST') return send(405, { error: 'method_not_allowed' });
    const accept = req.headers.accept ?? '';
    if (!accept.includes('application/json') || !accept.includes('text/event-stream')) fault('mcp: the accept header does not name both kinds of answer');

    const answer = (result, headers = {}) => {
      const reply = { jsonrpc: '2.0', id: message.id, result };
      if (!provider.stream) return send(200, reply, headers);
      // as a stream: something else first, then the answer, cut in the middle of a line, and the stream stays open
      res.writeHead(200, { 'content-type': 'text/event-stream', ...headers });
      const line = `event: message\r\ndata: ${JSON.stringify(reply)}\r\n\r\n`;
      res.write(': hello\r\n\r\nid: 1\r\ndata:\r\n\r\n');
      res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'working' } })}\n\n`);
      res.write(line.slice(0, 40));
      setTimeout(() => res.write(line.slice(40)), 5);
    };

    if (message?.method === 'initialize') {
      const session = random('session');
      if (sessions) openSessions.add(session);
      return answer(
        { protocolVersion: provider.version, capabilities: { tools: {} }, serverInfo: { name: `fake ${kind}`, version: '1' } },
        sessions ? { 'mcp-session-id': session } : {}
      );
    }
    if (sessions && !openSessions.has(req.headers['mcp-session-id'])) return send(404, { error: 'session not found' });
    if (req.headers['mcp-protocol-version'] !== provider.version) fault(`mcp: the version header is ${req.headers['mcp-protocol-version']}`);
    if (message?.method === 'notifications/initialized') return send(202, null);
    if (message?.method === 'tools/list') return answer({ tools: provider.tools ?? defaultTools() });
    if (message?.method === 'tools/call') {
      const out = runTool(message.params?.name, message.params?.arguments ?? {});
      if (out.error) return answer({ isError: true, content: [{ type: 'text', text: out.error }] });
      return answer({ content: [{ type: 'text', text: JSON.stringify(out) }], ...(structured ? { structuredContent: out } : {}) });
    }
    return send(200, { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32601, message: 'Method not found' } });
  });

  const otherUrl = `http://127.0.0.1:${await listen(other)}`;
  const issuer = `http://127.0.0.1:${await listen(auth)}`;
  const base = `http://127.0.0.1:${await listen(mcp)}`;
  const resource = `${base}${shape.path}`;
  provider.url = resource;
  provider.issuer = issuer;
  provider.defaultTools = defaultTools;
  return provider;
}

/** The words of one note, which must be nowhere but at the provider and in what the adapter gives back. */
export const NOTE_WORDS = ['zebra-ledger', 'quokka-summary', 'walrus-transcript'];

/** A meeting that ended `hoursAgo`, with NOTE_WORDS in its note. */
export function meeting(id, hoursAgo = 2, more = {}) {
  const end = Date.now() - hoursAgo * 3_600_000;
  return {
    id,
    title: `Landing sync ${id}`,
    start: new Date(end - 30 * 60_000).toISOString(),
    end: new Date(end).toISOString(),
    people: [
      { name: 'Dana Example', email: 'dana@example.test' },
      { name: 'Lee Sample', email: 'lee@example.test' },
    ],
    notes: `one plan on the page, the rest behind a link (${NOTE_WORDS[0]})`,
    summary: `They agreed on one plan (${NOTE_WORDS[1]})`,
    link: `https://notes.example.test/${id}`,
    transcript: `Dana: ${NOTE_WORDS[2]}`,
    ...more,
  };
}
