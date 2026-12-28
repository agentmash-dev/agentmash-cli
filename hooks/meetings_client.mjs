// Talks to a note-taker: an MCP client over Streamable HTTP and the OAuth
// sign-in that goes with it, in plain Node with no dependency. Everything here
// runs on the person's own machine. agentmash's server never talks to a
// note-taker and never holds a token for one.
//
// What it holds to:
//
// - It calls only the tools in NOTE_TAKERS, each with only the arguments named
//   there. A note-taker's server also offers tools that change, share or
//   transcribe a meeting. Anything that is not on the list is refused here,
//   before a request is made, whatever a server, a note or a model asks for.
// - A token goes in a header to the one address it was issued for, and no
//   redirect is ever followed.
// - What a provider answers is never put into an error. An error is one of our
//   own sentences, so that nothing of a note can reach a log or a terminal.
//
// The protocol is MCP 2025-11-25 and the versions before it that begin with
// `initialize`. The later one that has no sessions would go into `openClient`,
// in place of `exchange` and `begin`; nothing outside them knows the difference.

import crypto from 'node:crypto';
import net from 'node:net';

/**
 * The note-takers, and all that may be asked of each: tool, argument, and what
 * the argument may hold. `text` is one short string, `texts` a few of them.
 * The transcript is an argument of a tool Wispr Flow has us call, which is why
 * the arguments are on the list and not the tools alone.
 */
export const NOTE_TAKERS = freeze({
  granola: {
    label: 'Granola',
    url: 'https://mcp.granola.ai/mcp',
    tools: {
      get_account_info: {},
      search_meetings: { since: 'text', until: 'text', start_date: 'text', end_date: 'text', cursor: 'text' },
      get_meetings: { meeting_ids: 'texts', meeting_id: 'text' },
    },
  },
  wispr: {
    label: 'Wispr Flow',
    url: 'https://api.wisprflow.ai/connect/mcp', // with a slash at the end it answers with a redirect
    tools: {
      get_account_info: {},
      search_meetings: { since: 'text', until: 'text', cursor: 'text' },
      get_meeting: { meeting_id: 'text' },
    },
  },
});

function freeze(value) {
  for (const inner of Object.values(value)) if (inner && typeof inner === 'object') freeze(inner);
  return Object.freeze(value);
}

/** Protocol versions this client speaks, the one it offers first. */
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
/** How long one request may take, its answer included. The refresh lock waits longer than this (meetings.mjs). */
export const REQUEST_MS = 15_000;
/** How long the person has in the browser. */
export const SIGN_IN_MS = 5 * 60_000;
/** Between the end of one call of a tool and the next: Granola's free plan allows two a second. */
const GAP_MS = 550;
const ANSWER_BYTES = 8 * 1024 * 1024;
/** An access token this close to its end is renewed before it is used. */
const EXPIRY_MARGIN_MS = 60_000;
/** After "too many requests" with no time named, and the longest time a provider can make us wait. */
const BUSY_MS = 60_000;
const BUSY_MOST_MS = 60 * 60_000;
const TEXT_CHARS = 500;
const TEXTS_MOST = 10;

/**
 * Why a note-taker could not be read: `code` for the program and `message`, a
 * whole sentence, for the person. `retryAfterMs` comes with `busy`.
 *
 *   signed_out   the sign-in is over: connect again
 *   declined     the person said no in the browser
 *   plan, admin_off, cloud_sync, hipaa   the provider will not serve this account
 *   busy, slow, unreachable, not_json    try again later
 *   refused      any other refusal
 *   changed      the provider's server is not what this version knows
 *   unsafe       a check of the sign-in failed
 *   not_allowed  a tool or an argument that is not on our list
 */
export class MeetingsError extends Error {
  constructor(code, message, { retryAfterMs } = {}) {
    super(message);
    this.name = 'MeetingsError';
    this.code = code;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

const labelOf = (provider) => NOTE_TAKERS[provider].label;

const wrong = {
  signedOut: (p) => new MeetingsError('signed_out', `The sign-in to ${labelOf(p)} has ended. Connect it again with npx agentmash meetings connect ${p}.`),
  busy: (p, ms = BUSY_MS) => new MeetingsError('busy', `${labelOf(p)} says there were too many requests. agentmash waits before it asks again.`, { retryAfterMs: ms }),
  slow: (p) => new MeetingsError('slow', `${labelOf(p)} did not answer in time.`),
  unreachable: (p) => new MeetingsError('unreachable', `${labelOf(p)} could not be reached.`),
  failing: (p, status) => new MeetingsError('unreachable', `${labelOf(p)} answered with an error of its own (HTTP ${status}).`),
  notJson: (p) => new MeetingsError('not_json', `${labelOf(p)} answered with something that is not JSON.`),
  refused: (p, status) => new MeetingsError('refused', `${labelOf(p)} refused the request${status ? ` (${status})` : ''}.`),
  redirected: (p) => new MeetingsError('refused', `${labelOf(p)} sent the request on to another address, and agentmash does not send a sign-in after it.`),
  changed: (p) => new MeetingsError('changed', `${labelOf(p)}'s server has changed in a way this version of agentmash does not know.`),
  unsafe: (p, what) => new MeetingsError('unsafe', `The sign-in to ${labelOf(p)} was stopped, because ${what}.`),
};

/**
 * A refusal in the provider's own words, as one of ours, or null when they say
 * nothing we know. The provider's words themselves go no further than this.
 */
function knownRefusal(provider, words) {
  const text = String(words ?? '').slice(0, 4000);
  const label = labelOf(provider);
  if (/too many requests|rate limit/i.test(text)) return wrong.busy(provider);
  if (/cloud sync/i.test(text)) return new MeetingsError('cloud_sync', `${label} needs Cloud Sync turned on in its settings before your notes can be read.`);
  if (/hipaa/i.test(text)) return new MeetingsError('hipaa', `${label} does not open meeting notes to other apps for accounts covered by HIPAA.`);
  if (/\badmin(?:istrator)?s?\b|disabled (?:by|for) your organi[sz]ation/i.test(text)) return new MeetingsError('admin_off', `An admin of your ${label} workspace has turned off access through MCP.`);
  if (/\bupgrade\b|\bpaid plan\b|\b(?:your|current|free|this) plan\b|\bsubscription\b/i.test(text)) return new MeetingsError('plan', `Your ${label} plan does not include access through MCP.`);
  return null;
}

// ── addresses ───────────────────────────────────────────────────────────────

const isLoopback = (url) => url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]');

/**
 * Where a note-taker's server is. AGENTMASH_MEETINGS_GRANOLA_URL and
 * AGENTMASH_MEETINGS_WISPR_URL put a fake one in its place for a test, and
 * only one on this machine: any other address is refused rather than passed
 * over, so that a test with a typing mistake never reaches the real one.
 */
export function serverOf(provider, env = process.env) {
  const instead = env[`AGENTMASH_MEETINGS_${provider.toUpperCase()}_URL`];
  if (!instead) return NOTE_TAKERS[provider].url;
  const url = parsed(instead);
  if (!url || !isLoopback(url)) throw wrong.unsafe(provider, 'the address set for a test is not on this machine');
  return url.href;
}

function parsed(text) {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** `text` as an address we may use: https, or http on this machine when the note-taker itself is a fake one here. */
function safeAddress(provider, text, server) {
  const url = typeof text === 'string' ? parsed(text) : null;
  const local = isLoopback(new URL(server));
  if (!url || url.username || url.password || !(url.protocol === 'https:' || (local && isLoopback(url)))) {
    throw wrong.unsafe(provider, 'it named an address that is not safe to use');
  }
  return url;
}

// ── one request ─────────────────────────────────────────────────────────────

/**
 * One request, its answer read whole within `limitMs`. Resolves with { status,
 * headers, text }. With `until`, a stream of events is read only as far as the
 * message `until` accepts, which is then `message`.
 */
async function request(provider, url, { method = 'GET', headers = {}, body, limitMs = REQUEST_MS, until } = {}) {
  // Node gives each address of a name 250 ms to connect, and a server a continent away takes longer (cli/inbox.mjs)
  net.setDefaultAutoSelectFamilyAttemptTimeout?.(Math.max(10, Math.floor(limitMs / 2)));
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), limitMs);
  try {
    const res = await fetch(url, {
      method,
      headers: { accept: 'application/json', 'user-agent': 'agentmash', connection: 'close', ...headers },
      body,
      signal: control.signal,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) throw wrong.redirected(provider);
    const streamed = until && /^text\/event-stream\b/i.test(res.headers.get('content-type') ?? '');
    const read = await readAnswer(provider, res, streamed ? until : null);
    return { status: res.status, headers: res.headers, ...read };
  } catch (err) {
    if (err instanceof MeetingsError) throw err;
    // the cause may hold a piece of what was sent or received, so it stays here
    throw control.signal.aborted ? wrong.slow(provider) : wrong.unreachable(provider);
  } finally {
    clearTimeout(timer);
    control.abort(); // a stream that was read as far as its answer is still open
  }
}

async function readAnswer(provider, res, until) {
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  if (!res.body) return { text };
  for await (const chunk of res.body) {
    bytes += chunk.byteLength;
    if (bytes > ANSWER_BYTES) throw wrong.changed(provider);
    text += decoder.decode(chunk, { stream: true });
    if (!until) continue;
    // events end with an empty line; what follows the last one is still coming
    const events = text.split(/\r\n\r\n|\n\n|\r\r/);
    text = events.pop();
    for (const event of events) {
      const message = until(eventData(event));
      if (message) return { text: '', message };
    }
  }
  if (until) return { text: '', message: until(eventData(text)) };
  return { text };
}

/** The data of one server-sent event, its lines put together. */
const eventData = (event) =>
  event
    .split(/\r\n|\n|\r/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
    .join('\n');

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** How long a 429 asks us to wait: seconds or a date, never longer than an hour. */
function retryAfter(headers) {
  const said = headers.get('retry-after');
  const ms = /^\d+$/.test(said ?? '') ? Number(said) * 1000 : Date.parse(said ?? '') - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, BUSY_MOST_MS) : BUSY_MS;
}

/** What every answer is asked first, whoever gave it: too many requests, or a server that is down. */
function troubleOf(provider, res) {
  if (res.status === 429) return wrong.busy(provider, retryAfter(res.headers));
  if (res.status >= 500) return wrong.failing(provider, res.status);
  return null;
}

// ── signing in ──────────────────────────────────────────────────────────────

/** A public document of the sign-in: its JSON, or null where there is none at that address. */
async function metadata(provider, url, limitMs) {
  const res = await request(provider, url, { limitMs });
  const trouble = troubleOf(provider, res);
  if (trouble) throw trouble;
  if (res.status !== 200) return null;
  const json = parseJson(res.text);
  if (!json) throw wrong.notJson(provider);
  return json;
}

/** Whether a token for `resource` is one for `server`: the same place, and the same path or one above it. */
function covers(resource, server) {
  const a = parsed(resource);
  const b = new URL(server);
  if (!a || a.origin !== b.origin || a.hash) return false;
  const above = a.pathname.endsWith('/') ? a.pathname : `${a.pathname}/`;
  return `${b.pathname}/`.startsWith(above);
}

/**
 * Finds the sign-in of the note-taker at `server`: what the server says of
 * itself (RFC 9728), then what its sign-in server says (RFC 8414, or OpenID's
 * document). Each has to name the address it was asked at, or it is not used.
 */
async function discover(provider, server, limitMs) {
  // asked without a sign-in, the server says where its metadata is and what to ask for
  const first = await request(provider, server, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(helloMessage(0)),
    limitMs,
    until: () => true,
  });
  const trouble = troubleOf(provider, first);
  if (trouble) throw trouble;
  const challenge = first.headers.get('www-authenticate') ?? '';
  const said = (name) => new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(challenge)?.[1] ?? null;

  const { origin, pathname } = new URL(server);
  const places = [`${origin}/.well-known/oauth-protected-resource${pathname === '/' ? '' : pathname}`, `${origin}/.well-known/oauth-protected-resource`];
  const named = said('resource_metadata');
  if (named) {
    if (safeAddress(provider, named, server).origin !== origin) throw wrong.unsafe(provider, 'its description is kept at another address');
    places.unshift(named);
  }
  let resource = null;
  for (const place of new Set(places)) {
    resource = await metadata(provider, place, limitMs);
    if (resource) break;
  }
  const issuer = Array.isArray(resource?.authorization_servers) ? resource.authorization_servers[0] : null;
  if (!resource || typeof issuer !== 'string') throw wrong.changed(provider);
  if (typeof resource.resource !== 'string' || !covers(resource.resource, server)) throw wrong.unsafe(provider, 'the server described itself as another one');

  const at = safeAddress(provider, issuer, server);
  const path = at.pathname.replace(/\/$/, '');
  let auth = null;
  for (const place of new Set([
    `${at.origin}/.well-known/oauth-authorization-server${path}`,
    `${at.origin}/.well-known/openid-configuration${path}`,
    `${at.origin}${path}/.well-known/openid-configuration`,
  ])) {
    auth = await metadata(provider, place, limitMs);
    if (auth) break;
  }
  if (!auth) throw wrong.changed(provider);
  if (auth.issuer !== issuer) throw wrong.unsafe(provider, 'the sign-in server described itself as another one');
  if (!Array.isArray(auth.code_challenge_methods_supported) || !auth.code_challenge_methods_supported.includes('S256')) {
    throw wrong.unsafe(provider, 'the sign-in server does not protect the code it sends back (PKCE)');
  }
  if (!auth.registration_endpoint) throw wrong.changed(provider);
  const endpoint = (name) => safeAddress(provider, auth[name], server).href;

  // What to ask for: what the server asked, else what it lists, and a sign-in that lasts longer than an hour.
  const scopes = (said('scope') ?? (Array.isArray(resource.scopes_supported) ? resource.scopes_supported.join(' ') : '')).split(/\s+/).filter(Boolean);
  if (Array.isArray(auth.scopes_supported) && auth.scopes_supported.includes('offline_access') && !scopes.includes('offline_access')) scopes.push('offline_access');
  return {
    issuer,
    resource: resource.resource,
    scope: scopes.join(' '),
    issRequired: auth.authorization_response_iss_parameter_supported === true,
    authorize: endpoint('authorization_endpoint'),
    token: endpoint('token_endpoint'),
    register: endpoint('registration_endpoint'),
    revoke: auth.revocation_endpoint ? endpoint('revocation_endpoint') : null,
  };
}

/** Registers this machine as an app of its own, with no secret, for one loopback address. */
async function register(provider, found, redirect, limitMs) {
  const res = await request(provider, found.register, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'agentmash',
      client_uri: 'https://agentmash.dev',
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      application_type: 'native',
      ...(found.scope ? { scope: found.scope } : {}),
    }),
    limitMs,
  });
  const trouble = troubleOf(provider, res);
  if (trouble) throw trouble;
  const json = parseJson(res.text);
  if (res.status !== 200 && res.status !== 201) throw knownRefusal(provider, res.text) ?? wrong.refused(provider, `HTTP ${res.status}`);
  if (!json) throw wrong.notJson(provider);
  if (typeof json.client_id !== 'string' || !json.client_id) throw wrong.changed(provider);
  return json.client_id;
}

/** One request to the token endpoint. Resolves with { tokens }, or { error } with OAuth's own word for a refusal. */
async function askForTokens(provider, endpoint, form, limitMs) {
  const res = await request(provider, endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    limitMs,
  });
  const trouble = troubleOf(provider, res);
  if (trouble) throw trouble;
  const json = parseJson(res.text);
  if (res.status >= 400) return { error: typeof json?.error === 'string' ? json.error : '', status: res.status };
  if (!json) throw wrong.notJson(provider);
  if (typeof json.access_token !== 'string' || !json.access_token || !/^bearer$/i.test(json.token_type ?? '')) throw wrong.changed(provider);
  const seconds = Number(json.expires_in);
  return {
    tokens: {
      access_token: json.access_token,
      ...(typeof json.refresh_token === 'string' && json.refresh_token ? { refresh_token: json.refresh_token } : {}),
      expires_at: Number.isFinite(seconds) && seconds > 0 ? Date.now() + seconds * 1000 : null,
    },
  };
}

const same = (a, b) => {
  const digest = (text) => crypto.createHash('sha256').update(String(text)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
};

const page = (line) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>agentmash</title><body style="font:16px/1.5 system-ui,sans-serif;margin:20vh auto;max-width:28rem;padding:0 1rem"><p>${line}</p></body></html>`;

/**
 * The address on this machine the browser comes back to, on a port the system
 * picks. `answer(state, issuer, required, limitMs)` resolves with the code.
 * What comes with another state is not the answer to this sign-in: it is
 * turned away and the wait goes on. A wrong or missing issuer ends it (RFC 9207).
 */
async function loopback(provider) {
  let take = null;
  let timer = null;
  const { default: http } = await import('node:http'); // here, because every prompt's hook loads this file, and this takes several times as long as the rest of it
  const server = http.createServer((req, res) => {
    // whatever else runs on this machine can send something here, an address that is none included
    const url = parsed(`http://127.0.0.1${req.url}`);
    const [status, line] = req.method === 'GET' && url?.pathname === '/callback' && take ? take(url.searchParams) : [404, 'There is nothing here.'];
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' });
    res.end(page(line));
  });
  await new Promise((resolve, reject) => {
    server.once('error', () => reject(new MeetingsError('refused', 'agentmash could not open an address on this machine for the browser to come back to.')));
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    redirect: `http://127.0.0.1:${server.address().port}/callback`,
    answer: (state, issuer, required, limitMs) =>
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new MeetingsError('slow', `Nobody finished the sign-in to ${labelOf(provider)} in the browser, so nothing was connected.`)), limitMs);
        const end = (settle, value) => {
          take = null;
          clearTimeout(timer);
          settle(value);
        };
        take = (query) => {
          if (!same(query.get('state') ?? '', state)) return [400, 'This is not the sign-in agentmash is waiting for.'];
          const iss = query.get('iss');
          if (iss === null ? required : iss !== issuer) {
            end(reject, wrong.unsafe(provider, 'the answer came from another sign-in server'));
            return [400, 'Nothing was connected. You can close this tab.'];
          }
          const code = query.get('code');
          if (query.get('error') !== null || !code) {
            const refusal = knownRefusal(provider, query.get('error_description'));
            const declined = query.get('error') === 'access_denied';
            end(reject, refusal ?? (declined ? new MeetingsError('declined', `You said no to ${labelOf(provider)} in the browser, so nothing was connected.`) : wrong.refused(provider)));
            return [200, 'Nothing was connected. You can close this tab.'];
          }
          end(resolve, code);
          return [200, 'You can close this tab and go back to where you started.'];
        };
      }),
    close() {
      clearTimeout(timer);
      server.close();
      // a browser keeps its connection open, and that would keep the command open; the page above has gone by then
      setTimeout(() => server.closeAllConnections?.(), 250).unref();
    },
  };
}

/**
 * Signs in to a note-taker. `open(url)` is given the page the person says yes
 * on. Resolves with the sign-in, for a store to keep. Nothing is written here.
 */
export async function signIn({ provider, server = serverOf(provider), open, limitMs = SIGN_IN_MS, requestMs = REQUEST_MS }) {
  const found = await discover(provider, server, requestMs);
  const back = await loopback(provider);
  try {
    const client = await register(provider, found, back.redirect, requestMs);
    const verifier = crypto.randomBytes(32).toString('base64url');
    const state = crypto.randomBytes(32).toString('base64url');
    const url = new URL(found.authorize);
    const query = {
      response_type: 'code',
      client_id: client,
      redirect_uri: back.redirect,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      state,
      resource: found.resource,
      ...(found.scope ? { scope: found.scope } : {}),
      // OpenID gives a sign-in that lasts only where the person was asked for it
      ...(found.scope.split(' ').includes('offline_access') ? { prompt: 'consent' } : {}),
    };
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);

    const coming = back.answer(state, found.issuer, found.issRequired, limitMs);
    coming.catch(() => {}); // it can fail before the line below is reached
    await open(url.href);
    const code = await coming;

    const got = await askForTokens(
      provider,
      found.token,
      { grant_type: 'authorization_code', code, redirect_uri: back.redirect, client_id: client, code_verifier: verifier, resource: found.resource },
      requestMs
    );
    if (!got.tokens) throw wrong.refused(provider, `HTTP ${got.status}`);
    return {
      provider,
      server,
      issuer: found.issuer,
      resource: found.resource,
      client_id: client,
      token_endpoint: found.token,
      revocation_endpoint: found.revoke,
      ...got.tokens,
    };
  } finally {
    back.close();
  }
}

/** Whether OAuth's word for a refused renewal says that the sign-in is over, and not that something else went wrong. */
const OVER = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client']);

/** Spends the refresh token for a new sign-in. Call it only while holding the store's lock. */
async function renew(provider, saved, limitMs) {
  if (!saved.refresh_token) return null;
  const got = await askForTokens(
    provider,
    saved.token_endpoint,
    { grant_type: 'refresh_token', refresh_token: saved.refresh_token, client_id: saved.client_id, resource: saved.resource },
    limitMs
  );
  if (got.tokens) return { ...saved, ...got.tokens };
  if (OVER.has(got.error)) return null;
  throw wrong.refused(provider, `HTTP ${got.status}`);
}

/**
 * Ends a sign-in at the provider (RFC 7009), as far as it allows that: true
 * when it said yes. Never throws, and takes `limitMs` at most.
 */
export async function revokeSignIn(saved, { limitMs = 5000 } = {}) {
  if (!saved?.revocation_endpoint) return false;
  const until = Date.now() + limitMs;
  let ended = false;
  // the refresh token first: it is the one that would go on living
  for (const kind of ['refresh_token', 'access_token']) {
    if (!saved[kind]) continue;
    try {
      const res = await request(saved.provider, saved.revocation_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: saved[kind], token_type_hint: kind, client_id: saved.client_id }).toString(),
        limitMs: Math.max(1, until - Date.now()),
      });
      ended ||= res.status === 200;
    } catch {
      // the caller deletes the tokens either way
    }
  }
  return ended;
}

/**
 * A sign-in that is on no disk yet, for the first calls after signing in. The
 * one on the disk is signInStore in meetings.mjs, with the same four functions.
 */
export function memoryStore(saved) {
  let now = saved;
  return {
    read: () => now,
    write: (next) => (now = next),
    end: (token) => void (now?.access_token === token && (now = null)),
    alone: (work) => work(),
  };
}

// ── the client ──────────────────────────────────────────────────────────────

const helloMessage = (id) => ({
  jsonrpc: '2.0',
  id,
  method: 'initialize',
  params: { protocolVersion: VERSIONS[0], capabilities: {}, clientInfo: { name: 'agentmash', version: '1' } },
});

/**
 * Throws unless `name` with `args` is on our list for this provider, down to
 * the last argument. Returns the arguments as a plain copy of what was
 * checked, and the copy is what is sent.
 */
function allowed(provider, name, args) {
  const refuse = (what) => new MeetingsError('not_allowed', `agentmash does not ask ${labelOf(provider)} for that: ${what} is not on its list.`);
  const { tools } = NOTE_TAKERS[provider];
  if (typeof name !== 'string' || !Object.hasOwn(tools, name)) throw refuse('the tool');
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw refuse('what the tool was given');
  const short = (value) => typeof value === 'string' && value.length > 0 && value.length <= TEXT_CHARS;
  const checked = {};
  for (const key of Reflect.ownKeys(args)) {
    if (typeof key !== 'string' || !Object.hasOwn(tools[name], key)) throw refuse('an argument');
    const value = Array.isArray(args[key]) ? [...args[key]] : args[key];
    const fits = tools[name][key] === 'texts' ? Array.isArray(value) && value.length > 0 && value.length <= TEXTS_MOST && value.every(short) : short(value);
    if (!fits) throw refuse('what an argument holds');
    checked[key] = value;
  }
  return checked;
}

/**
 * A client for one note-taker the person is signed in to. `store` keeps the
 * sign-in: { read, write, end, alone }, where `alone(work)` runs `work` while
 * no other process renews the same one. { listTools, callTool, close }; there
 * is no way through it to any other method of the server.
 */
export function openClient({ provider, server = serverOf(provider), store, requestMs = REQUEST_MS, gapMs = GAP_MS }) {
  let session = null; // { id, version } once the server has said hello
  let ids = 0;
  let lastCall = -Infinity;

  /** The sign-in to use now. `stale` is an access token the server just turned away. */
  async function signedIn(stale = null) {
    // a sign-in is good for the one address it was made for, and never sent to another
    const usable = (saved) => Boolean(saved?.access_token) && saved.server === server;
    const good = (saved) => saved.access_token !== stale && !(saved.expires_at && saved.expires_at - Date.now() < EXPIRY_MARGIN_MS);
    const saved = store.read();
    if (!usable(saved)) throw wrong.signedOut(provider);
    if (good(saved)) return saved;
    return store.alone(async () => {
      // read again: whoever had the lock before us has probably renewed it, and the refresh token we knew is spent
      const now = store.read();
      if (!usable(now)) throw wrong.signedOut(provider);
      if (good(now)) return now;
      const next = await renew(provider, now, requestMs);
      if (!next) {
        store.end(now.access_token);
        throw wrong.signedOut(provider);
      }
      store.write(next);
      return next;
    });
  }

  /** Sends one message with a sign-in the server takes, renewed once if it has to be. */
  async function exchange(message) {
    let saved = await signedIn();
    for (let turn = 0; ; turn++) {
      const mine = (data) => {
        const got = parseJson(data);
        return (Array.isArray(got) ? got : [got]).find((m) => m && m.id === message.id && ('result' in m || 'error' in m)) ?? null;
      };
      const res = await request(provider, server, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${saved.access_token}`,
          ...(session ? { 'mcp-protocol-version': session.version } : {}),
          ...(session?.id ? { 'mcp-session-id': session.id } : {}),
        },
        body: JSON.stringify(message),
        limitMs: requestMs,
        until: mine,
      });
      if (res.status === 401) {
        if (turn > 0) {
          store.end(saved.access_token); // a token that was just made and is turned away: there is nothing left to try
          throw wrong.signedOut(provider);
        }
        saved = await signedIn(saved.access_token);
        continue;
      }
      const trouble = troubleOf(provider, res);
      if (trouble) throw trouble;
      if (res.status === 404 && session?.id) return { gone: true };
      if (res.status === 404) throw wrong.changed(provider);
      if (res.status >= 400) throw knownRefusal(provider, res.text) ?? wrong.refused(provider, `HTTP ${res.status}`);
      if (message.id === undefined) return {}; // nothing is answered to a notification
      if (res.message === undefined && !parseJson(res.text)) throw wrong.notJson(provider);
      const reply = res.message ?? mine(res.text);
      if (!reply) throw wrong.changed(provider);
      return { reply, headers: res.headers };
    }
  }

  async function begin() {
    session = null;
    const { reply, headers } = await exchange(helloMessage(++ids));
    if (reply.error) throw refusalOf(reply.error);
    const version = reply.result?.protocolVersion;
    if (!VERSIONS.includes(version)) throw wrong.changed(provider);
    session = { id: headers.get('mcp-session-id'), version };
    await exchange({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  const refusalOf = (error) => knownRefusal(provider, error?.message) ?? wrong.refused(provider, Number.isInteger(error?.code) ? `error ${error.code}` : '');

  async function ask(method, params) {
    if (!session) await begin();
    const message = () => ({ jsonrpc: '2.0', id: ++ids, method, params });
    let got = await exchange(message());
    if (got.gone) {
      // the server forgot the session, as it may at any time
      await begin();
      got = await exchange(message());
      if (got.gone) throw wrong.changed(provider);
    }
    if (got.reply.error) throw refusalOf(got.reply.error);
    return got.reply.result ?? {};
  }

  return {
    provider,
    /** The tools the server offers, as it describes them. */
    async listTools() {
      const tools = [];
      let cursor;
      for (let turn = 0; turn < 10; turn++) {
        const got = await ask('tools/list', cursor ? { cursor } : {});
        if (Array.isArray(got.tools)) tools.push(...got.tools.filter((t) => t && typeof t.name === 'string'));
        if (typeof got.nextCursor !== 'string' || !got.nextCursor || got.nextCursor === cursor) break;
        cursor = got.nextCursor;
      }
      return tools;
    },
    /** Calls one tool of our list. Resolves with its result, or throws a MeetingsError. */
    async callTool(name, args = {}) {
      const checked = allowed(provider, name, args); // the one place a tool is called from
      const wait = lastCall + gapMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(wait, gapMs)));
      const result = await ask('tools/call', { name, arguments: checked }).finally(() => (lastCall = Date.now()));
      if (result.isError) {
        const words = Array.isArray(result.content) ? result.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n') : '';
        throw knownRefusal(provider, words) ?? wrong.refused(provider);
      }
      return result;
    },
    /** Tells the server the session is over. Never throws, and is not worth waiting for. */
    async close() {
      const over = session;
      session = null;
      const token = store.read()?.access_token;
      if (!over?.id || !token) return;
      await request(provider, server, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}`, 'mcp-session-id': over.id, 'mcp-protocol-version': over.version },
        limitMs: Math.min(2000, requestMs),
      }).catch(() => {});
    },
  };
}
