// The agentmash mod: the part of the plugin that runs inside Claude Code and
// draws (https://code.claude.com/docs/en/plugins/mods/overview.md).
//
//   the band     one line above the prompt, only when there is news for this
//                session, gone when it goes stale; and the collision hold
//   the pane     /mash: the space, who is online with their agents and files,
//                claims, collisions, a few tasks in progress, the newest
//                files teammates shared, impact
//   the spinner  " · 2 teammates live" while Claude works, when they are
//   commands     /mash, /impact, /teammates, /who <path>, /open: answered here,
//                with no Claude turn
//   the receipt  at the end of a session, from the impact the server counted
//
// What it never does: hold anything up when agentmash is down or slow (every
// request has a timeout, every failure is said as "we can't reach agentmash"),
// approve anything on the person's behalf (the hold only ever calls next, or
// refuses on the person's own press), or touch an event the built-in guard
// cc-plugin-sec-default passes over for a mod a person installed
// (https://code.claude.com/docs/en/plugins/mods/admin.md, "Know which hooks of
// a user's mod don't run"). Where nothing draws (`claude -p`, the Agent SDK)
// it holds nothing and the hooks' text warning speaks as before.
//
// Everything the server said is kept in module variables and drawn from
// there; a reload of the module starts them over, and the next poll fills them.

import { connect, fetchImpact, fetchLobby, fetchShared, fetchSpace, sendAsk, REQUEST_TIMEOUT_MS } from './connection.mjs';
import { cabinetUrl } from './words.mjs';
import { drawBand, drawPane } from './draw.mjs';
import {
  askBody,
  askFailed,
  askedReason,
  holdSentence,
  holdsFor,
  impactText,
  news,
  paneLines,
  pickAnotherReason,
  receipt,
  spinnerWords,
  teammatesText,
  troubleSentence,
  whoText,
} from './view.mjs';

/**
 * How long the collision hold waits for a press before the edit goes ahead:
 * 8 seconds, approved by Damir on 2026-12-03, because Claude Code's 10-second
 * hook limit makes the plan's 20 seconds impossible. A wait of the mod's own
 * counts against that limit (reference.md, "Limits"; events.md: "Time spent
 * awaiting a promise of your own does count"), and a hook over it is skipped;
 * eight leaves room to read the decision and answer inside it.
 */
export const HOLD_MS = 8000;
/** How often the room is asked while the pane or a band shows: often enough that "live" means live. */
export const POLL_HOT_MS = 20_000;
/** How often otherwise: enough to notice news for the band and keep the spinner honest, at a third of the requests. */
export const POLL_COLD_MS = 60_000;
/** How long a band of news stays up: past this it is stale. */
export const BAND_NEWS_MS = 120_000;
/** How long the receipt stays in the band after /clear. */
export const RECEIPT_MS = 8000;
/** How long after "Edit anyway" the same file is not held again. */
export const ANYWAY_MS = 10 * 60_000;
/** The sign-in and the room are looked up again this often, so a login or a connect shows without a restart. */
export const RECONNECT_MS = 5 * 60_000;

const PANE = 'agentmash';
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

// what the server last said, and what this session did
let home = null;
let cwd = '';
let interactive = false;
let sessionId = null;
let conn = null;
let connectedAt = 0;
let lobby = null;
let polledAt = 0;
let space = null;
let tasks = null;
let shared = null;
let impactSession = null;
let impactSpace = null;
let paneOpen = false;
let paneView = { kind: 'home' };
let band = null;
let waitingBefore = null;
const said = new Set();
const touched = new Set();
const anyway = new Map();
let hold = null;
let asked = null;

/** The mods API as connection.mjs reads it: files and requests, each request held to REQUEST_TIMEOUT_MS. */
function ioFor($) {
  return {
    read: (path) => $.fs.read(path).then((text) => (typeof text === 'string' ? text : null), () => null),
    fetch: (url, init) =>
      new Promise((resolve) => {
        const timer = $.clock.after(REQUEST_TIMEOUT_MS, () => resolve({ status: 0, ok: false, text: '' }));
        $.http.fetch(url, init).then(
          (res) => {
            timer.cancel();
            resolve({ status: res.status, ok: res.ok, text: res.text });
          },
          () => {
            timer.cancel();
            resolve({ status: 0, ok: false, text: '' });
          }
        );
      }),
  };
}

/** This session's id, asked again after a /clear, which gives the process a new one. */
async function currentSession($) {
  if (!sessionId) sessionId = await $.session.id();
  return sessionId;
}

/**
 * Ask the room once: the sign-in and the room when they are old, the snapshot,
 * this session's impact, and while the pane is open its space, tasks, week and
 * the files shared with this person. A server that shares none is asked again
 * only when the sign-in is looked up again.
 * Then the band's news, and a redraw. Never throws.
 */
async function refresh($) {
  try {
    const io = ioFor($);
    const now = await $.clock.now();
    if (!conn || conn.kind !== 'ok' || now - connectedAt > RECONNECT_MS) {
      conn = await connect(io, { agentmashHome: home, cwd });
      connectedAt = now;
      if (shared?.kind === 'none') shared = null;
    }
    const before = lobby;
    lobby = await fetchLobby(io, conn, { now });
    polledAt = now;
    if (conn.kind === 'ok' || conn.token) impactSession = await fetchImpact(io, conn, { session: await currentSession($), now });
    if (paneOpen && conn.kind === 'ok') {
      if (shared?.kind !== 'none') shared = await fetchShared(io, conn, { now });
      space = await fetchSpace(io, conn, { now });
      if (space.kind === 'ok') {
        impactSpace = await fetchImpact(io, conn, { space: space.space.id, now });
        tasks = await fetchTasks(io, conn, space.space.id, now);
      }
    }
    if (lobby.kind === 'ok') {
      const found = news(lobby.data, { touched: [...touched], waitingBefore });
      waitingBefore = lobby.data.inbox?.waiting_for_you ?? 0;
      if (found && !said.has(found.key)) {
        said.add(found.key);
        band = { kind: 'news', text: found.text, until: now + BAND_NEWS_MS };
      }
    } else if (before?.kind === 'ok' && lobby.kind === 'unreachable' && touched.size) {
      // the room was there and is not now: said once, quietly, so a silent band is not read as an empty room
      band = { kind: 'news', text: troubleSentence('unreachable'), dim: true, until: now + BAND_NEWS_MS };
    }
    $.ui.invalidate('ui.render');
  } catch {
    // nothing to draw from this round; the next one asks again
  }
}

/** A few tasks in progress in the space (GET /api/v1/lobby/spaces/:id/tasks), as the pane lists them. */
async function fetchTasks(io, connection, spaceId, now) {
  const res = await io.fetch(`${connection.url}/api/v1/lobby/spaces/${encodeURIComponent(spaceId)}/tasks?status=in_progress`, {
    headers: { 'content-type': 'application/json', 'x-agentmash-room': connection.ref, 'x-agentmash-user': connection.token },
  });
  if (!res.ok) return { kind: res.status === 0 ? 'unreachable' : 'refused', at: now };
  try {
    const list = JSON.parse(res.text)?.tasks ?? [];
    return {
      kind: 'ok',
      at: now,
      tasks: list
        .filter((t) => typeof t?.title === 'string')
        .map((t) => ({ ref: t.ref ?? (typeof t.id === 'string' && /^T-\d+$/.test(t.id) ? t.id : null), title: t.title, who: (t.assignees ?? []).map((a) => a?.login ?? a?.user).filter(Boolean)[0] ?? null })),
    };
  } catch {
    return { kind: 'unreachable', at: now };
  }
}

/** The timer's tick: often while something shows, rarely otherwise. */
async function tick($) {
  const now = await $.clock.now();
  if ((band && band.until <= now) || (asked && asked.until <= now)) {
    if (band?.until <= now) band = null;
    if (asked?.until <= now) asked = null;
    $.ui.invalidate('ui.render');
  }
  const hot = paneOpen || Boolean(band) || Boolean(hold) || Boolean(asked);
  if (!hot && now - polledAt < POLL_COLD_MS) return;
  await refresh($);
}

/** The pane's id opened on a view; true when a surface draws it. */
async function openPane($, view) {
  paneView = view;
  paneOpen = true;
  const placed = await $.ui.open({ id: PANE, title: 'agentmash' });
  // what the pane needs beyond the snapshot, asked now rather than at the next tick
  refresh($);
  return placed?.isPlaced === true;
}

/**
 * The decision hooks/pre_tool_use.mjs left for this call (recordDecision in
 * hooks/lib.mjs), or null: ~/.agentmash/decisions/<tool_use_id>.json.
 */
async function readDecision($, toolUseId) {
  if (!home || !/^[A-Za-z0-9_-]{1,200}$/.test(String(toolUseId))) return null;
  try {
    const d = JSON.parse(await $.fs.read(`${home}/.agentmash/decisions/${toolUseId}.json`));
    return d && d.v === 1 && d.tool_use_id === toolUseId ? d : null;
  } catch {
    return null;
  }
}

/**
 * Hold the call: the band shows the three buttons and a countdown, and this
 * resolves with the person's press ('pick', 'ask', 'anyway') or 'timeout'.
 */
function holdOn($, d, ms) {
  return new Promise((resolve) => {
    let left = Math.ceil(ms / 1000);
    let countdown = null;
    let timer = null;
    const finish = (choice) => {
      if (!hold) return;
      hold = null;
      countdown?.cancel();
      timer?.cancel();
      $.ui.invalidate('ui.render');
      resolve(choice);
    };
    hold = { decision: d, left: () => left, finish };
    countdown = $.clock.every(1000, () => {
      left -= 1;
      $.ui.invalidate('ui.render');
    });
    timer = $.clock.after(ms, () => finish('timeout'));
    $.ui.invalidate('ui.render');
  });
}

/** The band's row now: the hold first, then an ask waiting for its answer, then news; null for none. */
function bandRow(now) {
  if (hold) {
    const d = hold.decision;
    return {
      kind: 'hold',
      text: holdSentence(d),
      login: d.login,
      left: hold.left(),
      onPick: () => hold?.finish('pick'),
      onAsk: () => hold?.finish('ask'),
      onAnyway: () => hold?.finish('anyway'),
    };
  }
  if (asked && asked.until > now) return { kind: 'asked', text: asked.text, onAnyway: asked.onAnyway };
  if (band && band.until > now) return band;
  return null;
}

/** Where no surface drew the pane: close it again, and let the skill of the same name answer as it would without the mod. */
async function closeUnplaced($, next, e) {
  paneOpen = false;
  await $.ui.close({ id: PANE });
  return next(e);
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    cwd = e.cwd;
    interactive = e.isInteractive === true;
    home = (await $.env.get('AGENTMASH_HOME')) ?? (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? null;
    if (interactive) {
      $.clock.every(POLL_HOT_MS, () => {
        tick($);
      });
      refresh($);
    }
    // Commands last, each on its own: a name Claude Code already has throws,
    // and a throwing session.start hook is skipped whole (api.md, "Add a
    // command"). The plugin's own skills hold the bare names of theirs (Claude
    // Code 2.1.304 lists only /impact and /open of these five), so for /mash,
    // /teammates and /who the hooks below answer the skill's own command
    // instead, before it reaches Claude.
    const commands = [
      { name: 'mash', description: 'Open or close the agentmash pane: your space, who is online and what their agents are editing', immediate: true },
      { name: 'impact', description: 'What agentmash counted for this session and your space this week', immediate: true },
      { name: 'teammates', description: 'Everyone in your agentmash space, with their agents and files', immediate: true },
      { name: 'who', description: 'Who edited a file in the last hour, and who holds it', argumentHint: '<path>', immediate: true },
      { name: 'open', description: 'The link to this space on agentmash.dev', immediate: true },
    ];
    for (const command of commands) {
      try {
        await $.command.register(command);
      } catch {
        // taken by Claude Code itself: the skill of the same name still runs as /agentmash:<name>
      }
    }
    return next(e);
  });

  // what this session edits, so the band speaks only about files that are this session's business
  on('tool.call', { tool: EDIT_TOOLS }, async ($, e, next) => {
    const file = typeof e.file_path === 'string' ? e.file_path : typeof e.notebook_path === 'string' ? e.notebook_path : null;
    // as the room names files: relative to the checkout, with forward slashes, on Windows too
    const slash = (p) => String(p).replace(/\\/g, '/');
    const top = conn?.top ? slash(conn.top) : null;
    if (file && top && slash(file).startsWith(`${top}/`)) touched.add(slash(file).slice(top.length + 1));
    return next(e);
  });

  // The collision hold, after the settings PreToolUse hook decided (tool.check
  // runs after it): the decision is the hook's own, read from the file it left.
  on('tool.check', { tool: EDIT_TOOLS }, async ($, e, next) => {
    const decided = await next(e);
    // nothing to hold where nobody can press (`-p`, the SDK, a host that answers asks), a call already refused, or while another holds
    if (!interactive || e.approver !== 'person' || decided?.decision === 'deny' || hold) return decided;
    const d = await readDecision($, e.tool_use_id);
    if (!holdsFor(d)) return decided;
    const now = await $.clock.now();
    if ((anyway.get(d.path) ?? 0) > now) return decided;
    const budget = next.budget?.remainingMs;
    const choice = await holdOn($, d, Number.isFinite(budget) ? Math.max(0, Math.min(HOLD_MS, budget - 1500)) : HOLD_MS);
    if (choice === 'pick') return { decision: 'deny', reason: pickAnotherReason(d) };
    if (choice === 'ask') {
      // sent after the hook answers, so a slow server never counts against the hook's own time
      const io = ioFor($);
      const editAnyway = () => {
        anyway.set(d.path, now + ANYWAY_MS);
        asked = null;
        $.ui.invalidate('ui.render');
        // the person's own choice, said to Claude in the mod's name, never as the person's words
        $.prompt.submit({ text: `The person chose to edit ${d.path} anyway after asking ${d.login}'s agent. Go ahead with that edit.` });
      };
      asked = { text: `Asking ${d.login}'s agent about ${d.path}.`, until: now + BAND_NEWS_MS, onAnyway: editAnyway };
      sendAsk(io, conn ?? { kind: 'unreachable' }, { to: d.login, body: askBody(d), now }).then((sent) => {
        asked = sent.kind === 'ok' ? { ...asked, text: `Asked ${d.login}'s agent about ${d.path}. The edit waits for you.` } : { ...asked, text: askFailed(d, sent.kind) };
        $.ui.invalidate('ui.render');
      });
      return { decision: 'deny', reason: askedReason(d) };
    }
    // "Edit anyway" and no answer in time: the call goes on exactly as it would without the mod
    if (choice === 'anyway') anyway.set(d.path, now + ANYWAY_MS);
    return decided;
  }).catch(($, e, next) => next(e));

  // /mash, /teammates and /who are the plugin's skills too (/agentmash:mash and
  // so on). Where a surface draws the pane, typing one opens it at once, with no
  // turn and no tokens; where nothing draws (`claude -p`), the skill runs as it
  // would without the mod. Claude invoking the skill on its own is a Skill tool
  // call, not a command, and is never answered here.
  on('command.run', { command: ['mash', 'agentmash:mash'] }, async ($, e, next) => {
    if (paneOpen && paneView.kind === 'home') {
      paneOpen = false;
      await $.ui.close({ id: PANE });
      return {};
    }
    return (await openPane($, { kind: 'home' })) ? {} : closeUnplaced($, next, e);
  });

  on('command.run', { command: ['teammates', 'agentmash:teammates'] }, async ($, e, next) =>
    (await openPane($, { kind: 'teammates' })) ? {} : closeUnplaced($, next, e)
  );

  on('command.run', { command: ['who', 'agentmash:who'] }, async ($, e, next) =>
    (await openPane($, { kind: 'who', file: e.args.trim() })) ? {} : closeUnplaced($, next, e)
  );

  on('command.run', { command: ['impact', 'agentmash:impact'] }, async ($) => {
    if (await openPane($, { kind: 'impact' })) return {};
    if (!lobby) await refresh($);
    return { text: impactText({ lobby, impactSession, impactSpace }), isTextDisplayOnly: true };
  });

  on('command.run', { command: ['open', 'agentmash:open'] }, async ($) => {
    if (!conn) conn = await connect(ioFor($), { agentmashHome: home, cwd });
    if (conn.kind === 'ok' && space?.kind !== 'ok') space = await fetchSpace(ioFor($), conn, { now: await $.clock.now() });
    const url = cabinetUrl(conn?.url ?? 'https://agentmash.dev', space?.kind === 'ok' ? space.space : null);
    return { text: `This space on agentmash.dev: ${url}`, isTextDisplayOnly: true };
  });

  // the person closed the pane (ctrl+x x, Esc) or it went away: /mash opens it again rather than closing it
  on('ui.close', { id: PANE }, ($, e, next) => {
    paneOpen = false;
    return next(e);
  });

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const E = $.ui.resolve(e);
    const now = await $.clock.now();
    const cabinet = cabinetUrl(conn?.url ?? 'https://agentmash.dev', space?.kind === 'ok' ? space.space : null);
    if (paneView.kind === 'home') return drawPane(E, paneLines({ lobby, space: space?.kind === 'ok' ? space.space : null, impactSession, impactSpace, tasks, shared, cabinet, now }));
    const text = paneView.kind === 'teammates' ? teammatesText(lobby) : paneView.kind === 'who' ? whoText(paneView.file, lobby, now) : impactText({ lobby, impactSession, impactSpace });
    return drawPane(E, { lines: String(text).split('\n').map((t) => ({ text: t })), link: lobby?.kind === 'ok' ? cabinet : null });
  });

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const now = await $.clock.now();
    const row = e.props.hasSurvey ? null : bandRow(now);
    if (!row) return next(e);
    const E = $.ui.resolve(e);
    // Before 2.1.323 the band was one drawing shared by every mod: keeping the rest of the chain's beside ours
    // keeps theirs; from 2.1.323 each mod has a row of its own and this child draws nothing more.
    return E.Box({ flexDirection: 'column', children: [drawBand(E, row), await next(e)] });
  }).catch(($, e, next) => next(e));

  on('ui.render', { component: 'Spinner' }, ($, e, next) => {
    const words = lobby?.kind === 'ok' ? spinnerWords(lobby.data) : null;
    return words ? next({ ...e, props: { ...e.props, suffix: `${words}${e.props.suffix ?? ''}` } }) : next(e);
  });

  // The receipt: from the impact the last poll brought (the session's end has
  // 1.5 seconds for every hook, so nothing is asked now), only when something
  // happened. After /clear the band shows it for a few seconds; on the way out
  // it goes to the transcript as a line Claude does not read.
  on('session.end', async ($, e, next) => {
    const said = receipt(impactSession);
    if (said) {
      $.ui.log([said.sentence, ...said.lines].join('\n'));
      if (e.reason === 'clear') {
        const now = await $.clock.now();
        band = { kind: 'news', text: said.sentence, until: now + RECEIPT_MS };
        $.ui.invalidate('ui.render');
      }
    }
    if (e.reason === 'clear') {
      sessionId = null;
      impactSession = null;
      touched.clear();
    }
    return next(e);
  });
}
