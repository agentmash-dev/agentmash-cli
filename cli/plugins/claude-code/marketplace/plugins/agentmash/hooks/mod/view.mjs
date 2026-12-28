// What the mod says, as plain data and plain sentences: the pane's lines, the
// band's one line, the spinner's few words, the receipt and the collision
// hold. No `$`, no drawing: draw.mjs turns these into a tree for whichever
// surface asks, and the commands print the same sentences where nothing draws.
//
// The words follow cli/plugins/source/OUTPUT.md: one calm sentence first,
// people by handle and agents by whose they are ("alim's Codex"), the person
// asking first and everyone else by name, never a prompt, a task in someone's
// words or a number we did not count, and an unreachable server never in the
// words of an empty room.

import { STUB_LEAD, buildReceipt, weekLines } from './words.mjs';

/** How each tool is named in a sentence. */
const TOOL_NAMES = {
  'claude-code': 'Claude Code',
  claude: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  gemini: 'Gemini',
  copilot: 'Copilot',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
};
export const agentName = (tool) => TOOL_NAMES[String(tool || '').toLowerCase()] ?? 'agent';

/** "alim's Codex", or "alim's agent" when the room did not say which tool. */
export const agentOf = (login, tool) => `${login}'s ${agentName(tool)}`;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const number = (n) => WORDS[n] ?? String(n);
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${number(n)} times`);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Local time of day, 18:40, for a claim's end. */
export function clock(ms) {
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A title somebody wrote as one line of the pane: nothing in it that cannot be seen, 80 characters at most. */
function oneLine(value) {
  const chars = [...String(value).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')];
  return chars.length <= 80 ? chars.join('') : `${chars.slice(0, 79).join('')}…`;
}

const minutesAgo = (iso, now) => {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const m = Math.max(0, Math.round((now - at) / 60_000));
  return m === 0 ? 'just now' : m < 60 ? `${plural(m, 'minute')} ago` : `${plural(Math.round(m / 60), 'hour')} ago`;
};

/** Whether a path someone else named is this one: the same, or a folder above it. */
export const covers = (claimed, file) => {
  const a = String(claimed || '').replace(/\/+$/, '');
  const b = String(file || '');
  return a !== '' && (a === b || b.startsWith(`${a}/`));
};

// ---------------------------------------------------------------- the room

/**
 * Everyone in the room, the viewer first and then by handle (case aside), with
 * whether they are live and each live agent with the newest file it edited:
 * [{ login, isYou, live, agents: [{ tool, file, session }] }]. Ordered by name so
 * no list reads as a ranking.
 */
export function people(data) {
  const developers = Array.isArray(data?.developers) ? data.developers : [];
  const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
  const activity = Array.isArray(data?.activity) ? data.activity : [];
  // the newest edit of each session (the feed is newest first)
  const fileOf = new Map();
  for (const item of activity) {
    if (item?.kind === 'edit' && item.session_id && item.file_path && !fileOf.has(item.session_id)) fileOf.set(item.session_id, item.file_path);
  }
  const rows = developers
    .filter((d) => typeof d?.name === 'string')
    .map((d) => ({
      login: d.name,
      isYou: d.is_you === true,
      live: d.presence === 'active',
      presence: d.presence,
      agents: sessions
        .filter((s) => s?.owner === d.name && s.presence === 'active')
        .map((s) => ({ tool: s.agent, file: fileOf.get(s.id) ?? null, session: s.id })),
    }));
  return rows.sort((a, b) => (a.isYou !== b.isYou ? (a.isYou ? -1 : 1) : a.login.toLowerCase().localeCompare(b.login.toLowerCase())));
}

/** How many teammates (not you) have a live agent. */
export const liveTeammates = (data) => people(data).filter((p) => !p.isYou && p.live).length;

/** Claims by others, by handle: [{ login, paths, until }]. */
export function claimsOf(data, me) {
  const claims = Array.isArray(data?.claims) ? data.claims : [];
  return claims
    .filter((c) => typeof c?.developer === 'string' && c.developer !== me)
    .map((c) => ({ login: c.developer, paths: Array.isArray(c.paths) ? c.paths : [], until: Date.parse(c.expires_at) }))
    .sort((a, b) => a.login.toLowerCase().localeCompare(b.login.toLowerCase()));
}

/** Collisions in the feed that involve the viewer: [{ file, with, at }], newest first. */
export function collisionsOf(data, me) {
  const activity = Array.isArray(data?.activity) ? data.activity : [];
  return activity
    .filter((a) => a?.kind === 'collision' && a.file_path && (a.actor === me || (a.peers ?? []).some((p) => p?.developer === me)))
    .map((a) => ({ file: a.file_path, with: a.actor === me ? (a.peers ?? []).map((p) => p.developer).find((d) => d !== me) ?? null : a.actor, at: a.at }));
}

// ---------------------------------------------------------------- what is said when there is nothing to show

/** The one sentence for a state that is not an answer, or null for an answer. Unreachable and empty never share words. */
export function troubleSentence(kind) {
  switch (kind) {
    case 'signed_out':
      return 'This machine is not signed in to agentmash yet. Run npx agentmash login in a terminal to see your team here.';
    case 'not_connected':
      return 'This folder is not connected to an agentmash space. Run npx agentmash init in the repository to connect it.';
    case 'paused':
      return 'agentmash is paused for this repository until you run npx agentmash login again, so GitHub can say what you can push to.';
    case 'unreachable':
      return "We can't reach agentmash right now, so who is here is unknown. Your agents go on as usual.";
    case 'refused':
      return 'agentmash did not let this machine read the space. Run npx agentmash doctor to see why.';
    default:
      return null;
  }
}

/** The pane's first sentence for a room that answered. */
export function roomSentence(data) {
  const rows = people(data);
  const others = rows.filter((p) => !p.isYou);
  const live = others.filter((p) => p.live);
  const mine = rows.find((p) => p.isYou)?.agents.length ?? 0;
  if (others.length === 0) {
    return mine > 1 ? `You are the only one here so far, with ${number(mine)} of your agents working.` : 'You are the only one here so far.';
  }
  if (live.length === 0) return `Nobody else is working right now; ${plural(others.length, 'teammate')} ${others.length === 1 ? 'is' : 'are'} in this space.`;
  const agents = live.reduce((n, p) => n + p.agents.length, 0);
  return `${capital(number(live.length))} ${live.length === 1 ? 'teammate is' : 'teammates are'} working right now, with ${plural(agents, 'agent')} between them.`;
}

// ---------------------------------------------------------------- impact
//
// Impact in the shared words (words.mjs): the session line is the receipt's
// sentence, the week is the impact tool's "steered away" and "went ahead",
// and an example answer says it is one. Never a number the server did not send.

/** This session's impact in one sentence, or null when nothing settled yet or the server counts none. */
export function sessionImpactSentence(answer) {
  if (answer?.kind !== 'ok') return null;
  const said = buildReceipt(answer.data);
  return said ? said.split('\n')[0] : null;
}

/** The space's week, as lines, or [] when there is nothing to say. */
export function spaceImpactLines(answer) {
  if (answer?.kind !== 'ok' || !answer.data?.totals) return [];
  return weekLines(answer.data.totals);
}

/** Whether an answer is the server's fixed example rather than counted numbers. */
const isExample = (answer) => answer?.kind === 'ok' && answer.data?.source === 'stub';

/**
 * The end-of-session receipt (commands-and-output.md): hooks/lib.mjs's own
 * sentence and lines, only for counted numbers (`source: "live"`), as the
 * hooks' receipt is: an example's numbers never happened. Null for silence.
 */
export function receipt(answer) {
  if (answer?.kind !== 'ok' || answer.data?.source !== 'live') return null;
  const said = buildReceipt(answer.data);
  if (!said) return null;
  const [sentence, ...lines] = said.split('\n');
  return { sentence, lines };
}

// ---------------------------------------------------------------- the pane

/**
 * The pane, as lines: [{ text, dim?, bold?, dot? }], plus the cabinet link.
 * `dot` is a status dot beside a name ('live' or 'idle'), the one mark the
 * design rules allow.
 */
export function paneLines({ lobby, space, impactSession, impactSpace, tasks, shared, cabinet, now = Date.now() }) {
  const lines = [];
  const trouble = troubleSentence(lobby?.kind);
  if (trouble || lobby?.kind !== 'ok') {
    lines.push({ text: trouble ?? troubleSentence('unreachable') });
    return { lines, link: lobby?.kind === 'unreachable' ? null : cabinet };
  }
  const data = lobby.data;
  const me = data.you;
  const where = space?.name || data.label || data.repo;
  if (where) lines.push({ text: where, bold: true });
  lines.push({ text: roomSentence(data) });
  lines.push({ text: '' });
  for (const p of people(data)) {
    const doing = p.agents.length
      ? p.agents.map((a) => (a.file ? `${agentName(a.tool)} in ${a.file}` : `${agentName(a.tool)}`)).join(', ')
      : p.presence === 'idle'
        ? 'idle'
        : 'away';
    lines.push({ text: `${p.isYou ? `${p.login} (you)` : p.login}  ${doing}`, dot: p.live ? 'live' : 'idle', dim: !p.live });
  }
  const claims = claimsOf(data, me);
  if (claims.length) {
    lines.push({ text: '' }, { text: 'Claims', bold: true });
    for (const c of claims.slice(0, 5)) lines.push({ text: `${c.login} holds ${c.paths.join(', ') || 'a scope'}${clock(c.until) ? ` until ${clock(c.until)}` : ''}` });
  }
  const collisions = collisionsOf(data, me);
  if (collisions.length) {
    lines.push({ text: '' }, { text: 'Active collisions', bold: true });
    for (const c of collisions.slice(0, 3)) lines.push({ text: `${c.file}${c.with ? ` with ${c.with}` : ''}, ${minutesAgo(c.at, now) ?? 'recently'}` });
  }
  const doing = (tasks?.kind === 'ok' ? tasks.tasks : []).slice(0, 3);
  if (doing.length) {
    lines.push({ text: '' }, { text: 'In progress', bold: true });
    for (const t of doing) lines.push({ text: `${t.ref ? `${t.ref} ` : ''}${t.title}${t.who ? `, ${t.who}` : ''}` });
  }
  if (shared?.kind === 'ok' && shared.newest.length) {
    lines.push({ text: '' }, { text: 'Shared with you', bold: true });
    // whose it is first, so that nothing in a title can say it is somebody else's
    for (const s of shared.newest) lines.push({ text: `${s.sender}  ${oneLine(s.title)}` });
    if (shared.count > shared.newest.length) lines.push({ text: `${shared.count}${shared.more ? ' or more' : ''} files in all. npx agentmash context lists them.`, dim: true });
  }
  const said = [sessionImpactSentence(impactSession), ...spaceImpactLines(impactSpace)].filter(Boolean);
  if (said.length) {
    lines.push({ text: '' });
    if (isExample(impactSession) || isExample(impactSpace)) lines.push({ text: STUB_LEAD, dim: true });
    for (const s of said) lines.push({ text: s, dim: true });
  }
  return { lines, link: cabinet };
}

// ---------------------------------------------------------------- the band

/**
 * News for the band from the newest snapshot: a teammate's live agent in a
 * file this session touched, or a claim of theirs covering one, or a reply
 * waiting. { key, text } or null. `key` changes only when the news does, so the
 * band can stay quiet about what it already said.
 */
export function news(data, { touched = [], me = data?.you, waitingBefore = null } = {}) {
  if (!data) return null;
  const mine = new Set(touched);
  const claims = claimsOf(data, me);
  for (const p of people(data)) {
    if (p.isYou || !p.live) continue;
    for (const a of p.agents) {
      if (!a.file || !mine.has(a.file)) continue;
      const claim = claims.find((c) => c.login === p.login && c.paths.some((path) => covers(path, a.file)));
      const until = claim && clock(claim.until) ? `, claimed until ${clock(claim.until)}` : '';
      return { key: `in:${p.login}:${a.tool}:${a.file}`, text: `${agentOf(p.login, a.tool)} is in ${a.file}${until}.` };
    }
  }
  for (const c of claims) {
    const hit = [...mine].find((file) => c.paths.some((path) => covers(path, file)));
    if (hit) return { key: `claim:${c.login}:${c.paths.join(',')}`, text: `${c.login} claimed ${c.paths.join(', ')}${clock(c.until) ? ` until ${clock(c.until)}` : ''}, which covers ${hit}.` };
  }
  const waiting = data.inbox?.waiting_for_you ?? 0;
  if (waitingBefore !== null && waiting > waitingBefore) {
    return { key: `inbox:${waiting}`, text: `${capital(number(waiting))} ${waiting === 1 ? 'request' : 'requests'} from a teammate ${waiting === 1 ? 'waits' : 'wait'} for you. Ask Claude to check your agentmash inbox.` };
  }
  return null;
}

/** The spinner's few words while Claude works, or null when no teammate is live. */
export function spinnerWords(data) {
  const n = liveTeammates(data);
  return n ? ` · ${plural(n, 'teammate')} live` : null;
}

// ---------------------------------------------------------------- the collision hold

/**
 * Whether the hook's decision is one the mod holds an edit for: ACTIVE
 * COLLISION, or PARALLEL EDIT on a file someone else claimed (the plan's
 * "collision moment"), with someone to name.
 */
export const holdsFor = (d) => Boolean(d && d.login && (d.level === 'active' || (d.level === 'parallel' && d.claimed)));

/** The hold's sentence: who is on the file and, when it is claimed, until when. */
export function holdSentence(d) {
  const who = agentOf(d.login, d.tool);
  const what = d.level === 'active' ? `${who} is editing ${d.path} right now` : `${who} edited ${d.path} on another branch`;
  const claim = d.claimed ? `, and ${d.claimed_by === d.login || !d.claimed_by ? 'it is' : `${d.claimed_by} has it`} claimed${clock(d.claimed_until) ? ` until ${clock(d.claimed_until)}` : ''}` : '';
  return `${what}${claim}.`;
}

/** What Claude reads when the person picks another file. */
export const pickAnotherReason = (d) =>
  `The person chose not to edit ${d.path} now, because ${agentOf(d.login, d.tool)} is working in it (agentmash). ` +
  'Pick another file for this change, or work on another part of the task, and come back to this file later.';

/** What Claude reads when the person asked the teammate's agent. */
export const askedReason = (d) =>
  `The person asked ${d.login}'s agent through agentmash whether you may edit ${d.path}, and has not had an answer yet. ` +
  'Work on another part of the task meanwhile; check_inbox of the agentmash MCP server shows the reply when it comes.';

/** The words the ask carries: the person pressed the button, and these say only what the room already knows. */
export const askBody = (d) => `May my agent edit ${d.path}? agentmash says yours is working in it, and mine is about to change it.`;

/** The ask that failed, said in one sentence for the band. */
export const askFailed = (d, kind) =>
  kind === 'unreachable' ? `We could not reach agentmash, so ${d.login} was not asked. The edit waits for you.` : `agentmash did not send the question to ${d.login}. The edit waits for you.`;

// ---------------------------------------------------------------- the instant commands, as text where nothing draws

export function teammatesText(lobby) {
  const trouble = troubleSentence(lobby?.kind);
  if (trouble) return trouble;
  const rows = people(lobby.data);
  return [roomSentence(lobby.data), ...rows.map((p) => `${p.live ? '●' : '○'} ${p.isYou ? `${p.login} (you)` : p.login}  ${p.agents.map((a) => (a.file ? `${agentName(a.tool)} in ${a.file}` : agentName(a.tool))).join(', ') || (p.presence === 'idle' ? 'idle' : 'away')}`)].join('\n');
}

export function whoText(file, lobby, now = Date.now()) {
  const trouble = troubleSentence(lobby?.kind);
  if (trouble) return trouble;
  if (!file) return 'Name a file after the command, for example /who src/api/auth.ts.';
  const data = lobby.data;
  const wanted = String(file).replace(/^\.\//, '');
  const edits = (Array.isArray(data.activity) ? data.activity : []).filter((a) => a?.kind === 'edit' && a.file_path && (a.file_path === wanted || a.file_path.endsWith(`/${wanted}`)));
  const holders = claimsOf(data, null).filter((c) => c.paths.some((p) => covers(p, wanted)));
  const lines = [];
  if (edits.length === 0) lines.push(`Nobody has edited ${wanted} in the last hour.`);
  else {
    const byWho = new Map();
    for (const e of edits) if (!byWho.has(e.actor)) byWho.set(e.actor, e);
    lines.push(`${capital(number(byWho.size))} ${byWho.size === 1 ? 'person' : 'people'} edited ${wanted} in the last hour.`);
    for (const [who, e] of [...byWho].sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()))) lines.push(`${who}, ${minutesAgo(e.at, now) ?? 'recently'}${e.branch ? ` on ${e.branch}` : ''}`);
  }
  for (const c of holders) lines.push(`${c.login} holds it${clock(c.until) ? ` until ${clock(c.until)}` : ''}.`);
  lines.push('Ask Claude who changed it to see its whole history.');
  return lines.join('\n');
}

export function impactText({ lobby, impactSession, impactSpace }) {
  if (impactSession?.kind === 'not_counted' || impactSpace?.kind === 'not_counted') return 'This agentmash server does not count impact yet, so there are no numbers to show.';
  if ([impactSession?.kind, impactSpace?.kind].includes('unreachable')) return "We can't reach agentmash right now, so what it counted is unknown.";
  const trouble = troubleSentence(lobby?.kind === 'ok' ? null : lobby?.kind);
  if (trouble && lobby?.kind !== 'unreachable') return trouble;
  const said = [sessionImpactSentence(impactSession) ?? 'agentmash this session: no warning has settled yet.', ...spaceImpactLines(impactSpace)];
  return [...(isExample(impactSession) || isExample(impactSpace) ? [STUB_LEAD] : []), ...said].join('\n');
}
