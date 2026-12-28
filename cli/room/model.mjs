// `agentmash room`: the model. One reading of a space folds into the state the
// window draws: who is in which file, who holds what and for how long, where
// two agents meet, and the moments agentmash changed what an agent did.
//
// A reading is what the server says about the room (members, activity,
// collisions, and the space's impact when the server counts it) plus `local`:
// the warnings this machine's hooks showed its own agents before an edit,
// which never leave the machine. Nothing here guesses. A moment is written
// only from something that happened: a warning shown, the edit that followed
// it, claims made, a collision that appeared or went away.

import path from 'node:path';

/** How many feed entries the state keeps: more than any screen shows. */
const KEEP_EVENTS = 200;
/** A warning settles on the same session's next edit inside this window, the server's own window for impact. */
const SETTLE_MS = 10 * 60_000;
/** Claims made by one person within this long of each other are one piece of work split between agents. */
const SPLIT_MS = 90_000;
/** How long a file keeps the mark of the agent that came to it after a warning. */
const STEERED_MARK_MS = 3 * 60_000;
/** A claim with nobody in its files is a desk only this long after it was made: older, it is a count, not a picture. */
const FRESH_CLAIM_MS = 30 * 60_000;
/** How long a moment stays up as a notification before it is only a line in the feed. */
export const TOAST_MS = 7000;

export const TOOL_NAMES = {
  claude: 'Claude Code',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  copilot: 'Copilot',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity',
  opencode: 'OpenCode',
};

/** The moments that are agentmash's doing, which get a notification. The rest is the room going about its work. */
export const HELP = new Set(['caught', 'steered', 'split', 'collision', 'settled']);

const toolName = (tool) => TOOL_NAMES[String(tool ?? '').toLowerCase().split(':')[0]] ?? null;
const base = (file) => String(file).split('/').pop();
export const asName = (name) => (/^[a-z][a-z0-9-]*$/.test(name) ? name[0].toUpperCase() + name.slice(1) : name);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const possessive = (name) => `${name}${/s$/i.test(name) ? '’' : '’s'}`;

/** The state before the first reading. `opened` is when the window opened, for "since 15:02". */
export function initial(now = Date.now()) {
  return {
    space: null,
    demo: false,
    you: new Set(),
    names: new Map(),
    colors: new Map(),
    people: [],
    files: [],
    events: [],
    toasts: [],
    counts: { caught: 0, steered: 0, split: 0, settled: 0 },
    impact: null,
    opened: now,
    first: true,
    seq: 0,
    // what was seen in earlier readings, so a moment is written once however often the room is read
    seen: new Set(),
    claims: new Map(),
    collisions: new Map(),
    editing: new Set(),
    tools: new Map(),
    pending: new Map(),
    steered: new Map(),
    lastSplit: new Map(),
    // each agent's number beside its person's name, given once and kept, so "Claude·2" stays Claude·2
    numbers: new Map(),
    nextNumber: new Map(),
    // folders in the order they first had someone in them, so a room never jumps to another place on the screen
    zones: [],
  };
}

/** "you", "your Claude Code", "Alim’s Codex", "Alim’s agent": how a sentence names an agent. */
function agentOf(state, developer, session, { start = false } = {}) {
  const tool = state.tools.get(session) ?? null;
  if (state.you.has(developer)) return `${start ? 'Your' : 'your'} ${tool ?? 'agent'}`;
  return `${possessive(nameOf(state, developer))} ${tool ?? 'agent'}`;
}

const nameOf = (state, login) => state.names.get(login) ?? asName(String(login ?? 'someone'));

/**
 * Folds one reading into the state and returns it. On the first reading the
 * room's log is history: it fills the feed quietly, and no claim, collision or
 * warning in it becomes a notification.
 */
export function fold(prev, reading, now = Date.now()) {
  const state = prev ?? initial(now);
  const { members, activity, collisions, impact, local } = reading ?? {};
  const first = state.first;
  const add = (kind, at, text, extra = {}) => {
    const event = { id: ++state.seq, kind, at, text, help: HELP.has(kind) && !first, ...extra };
    state.events.push(event);
    if (event.help) {
      if (kind in state.counts) state.counts[kind] += 1;
      state.toasts.push({ ...event, from: now, until: now + TOAST_MS });
    }
    return event;
  };

  state.space = members?.label || members?.repo || activity?.label || state.space;
  state.demo = Boolean(reading?.demo);
  for (const login of Array.isArray(activity?.you) ? activity.you : []) state.you.add(login);
  for (const m of members?.members ?? []) {
    state.names.set(m.login, asName(m.display_name || m.login));
    if (m.is_you) state.you.add(m.login);
    for (const s of m.sessions ?? []) if (s?.id && toolName(s.agent)) state.tools.set(s.id, toolName(s.agent));
  }
  for (const d of activity?.developers ?? []) if (d?.developer && d.display_name) state.names.set(d.developer, asName(d.display_name));
  // which agent a session is, from the tool its reports name ("codex:apply_patch"): the room's session rows do not say
  for (const e of activity?.events ?? []) if (e?.session_id && toolName(e.tool)) state.tools.set(e.session_id, toolName(e.tool));
  for (const w of local ?? []) if (w?.session && toolName(w.tool)) state.tools.set(w.session, toolName(w.tool));
  colorPeople(state, members, activity);

  // 1. what this machine's hooks told its agents, before the edits that follow them
  for (const w of [...(local ?? [])].sort((a, b) => a.at - b.at)) {
    const id = `local:${w.id ?? `${w.session}:${w.file}:${w.at}`}`;
    if (state.seen.has(id)) continue;
    state.seen.add(id);
    const sentence = warned(state, w);
    if (!sentence) continue;
    add(sentence.kind, w.at ?? now, sentence.text, { file: w.file, who: w.other?.login });
    if (sentence.kind === 'caught') state.pending.set(w.session, { file: w.file, at: w.at ?? now, other: w.other });
  }

  // 2. the room's log, oldest first. Agents of one person starting together are one line, not one each.
  const started = new Map();
  const log = [...(activity?.events ?? [])].filter(Boolean).sort((a, b) => a.ts - b.ts);
  for (const e of log) {
    const id = `log:${e.id}`;
    if (state.seen.has(id)) continue;
    state.seen.add(id);
    if (e.event_type === 'edit' && e.file_path) {
      const open = state.pending.get(e.session_id);
      if (open && e.ts - open.at <= SETTLE_MS) {
        state.pending.delete(e.session_id);
        if (e.file_path === open.file) {
          add('went-ahead', e.ts, `${agentOf(state, e.developer, e.session_id, { start: true })} edited ${base(open.file)} anyway.`, { file: open.file });
        } else {
          add('steered', e.ts, `${agentOf(state, e.developer, e.session_id, { start: true })} went to ${base(e.file_path)} instead.`, { file: e.file_path, from: open.file });
          state.steered.set(e.file_path, { from: open.file, until: e.ts + STEERED_MARK_MS, developer: e.developer });
          state.editing.add(`${e.session_id}:${e.file_path}`);
          continue;
        }
      }
      // the first edit of a file in a session is the news; the tenth is not
      const key = `${e.session_id}:${e.file_path}`;
      if (!state.editing.has(key)) started.set(e.developer, [...(started.get(e.developer) ?? []), e]);
      state.editing.add(key);
    } else if (e.event_type === 'session_end') {
      add('finished', e.ts, `${agentOf(state, e.developer, e.session_id, { start: true })} finished.`);
    }
  }
  for (const [developer, edits] of started) {
    const last = edits.at(-1);
    if (edits.length === 1 || first) for (const e of edits) add('started', e.ts, `${agentOf(state, developer, e.session_id, { start: true })} started on ${e.file_path}.`, { file: e.file_path });
    else {
      const sessions = new Set(edits.map((e) => e.session_id)).size;
      const who = sessions > 1 ? (state.you.has(developer) ? `Your ${sessions} agents` : `${possessive(nameOf(state, developer))} ${sessions} agents`) : agentOf(state, developer, last.session_id, { start: true });
      add('started', last.ts, `${who} started on ${listFiles(edits.map((e) => e.file_path))}.`, { file: last.file_path });
    }
  }

  // 3. claims: new ones, the ones that went, and work split between agents
  const held = new Map();
  for (const c of activity?.claims ?? []) {
    if (!c || !Array.isArray(c.paths) || !c.paths.length) continue;
    held.set(String(c.id ?? `${c.developer}:${c.paths.join(',')}`), c);
  }
  if (!first) {
    const fresh = [...held].filter(([id]) => !state.claims.has(id)).map(([, c]) => c);
    const byPerson = new Map();
    for (const c of fresh) byPerson.set(c.developer, [...(byPerson.get(c.developer) ?? []), c]);
    for (const [developer, made] of byPerson) {
      const who = state.you.has(developer) ? 'Your agents' : `${possessive(nameOf(state, developer))} agents`;
      const whose = state.you.has(developer) ? 'Your task' : `${possessive(nameOf(state, developer))} task`;
      const recent = state.lastSplit.get(developer);
      if (made.length >= 2) {
        const pieces = made.map((c) => c.task || c.paths.map(base).join(', '));
        add('split', now, `${whose} is split across ${made.length} agents.`, { pieces, who: developer });
        state.lastSplit.set(developer, now);
      } else if (recent && now - recent < SPLIT_MS) {
        // one more piece of the same split: a line, not a second notification
        const c = made[0];
        add('claimed', now, `${who} took one more piece: ${c.paths.map(base).join(', ')}${c.task ? ` for “${clip(c.task, 48)}”` : ''}.`, { file: c.paths[0] });
      } else {
        const c = made[0];
        add('claimed', now, `${agentOf(state, developer, c.session_id, { start: true })} claimed ${listFiles(c.paths)}${c.task ? ` for “${clip(c.task, 48)}”` : ''}.`, { file: c.paths[0] });
      }
    }
    for (const [id, c] of state.claims) {
      if (!held.has(id)) add('released', now, `${agentOf(state, c.developer, c.session_id, { start: true })} let go of ${listFiles(c.paths)}.`, { file: c.paths[0] });
    }
  }
  state.claims = held;

  // 4. collisions, the ones that appeared and the ones that went away
  const active = new Map();
  for (const c of collisions?.collisions ?? []) if (c && typeof c.file_path === 'string') active.set(c.file_path, c);
  if (!first) {
    for (const [file, c] of active) {
      if (state.collisions.has(file)) continue;
      const theirs = [...new Set((c.theirs ?? []).map((t) => t.developer))];
      const other = theirs.length ? listNames(theirs.map((login) => `${possessive(nameOf(state, login))} ${toolIn(members, login, file) ?? 'agent'}`)) : 'a teammate’s agent';
      const mine = [...state.you].map((login) => toolIn(members, login, file)).find(Boolean);
      add('collision', now, `Your ${mine ?? 'agent'} and ${other} are both in ${base(file)}.`, { file });
    }
    for (const [file, c] of state.collisions) {
      if (active.has(file)) continue;
      const moved = whoMoved(state, members, c, file);
      add('settled', now, `${base(file)} is clear.${moved ? ` ${moved}` : ''}`, { file });
    }
  }
  state.collisions = active;

  for (const [file, mark] of state.steered) if (mark.until < now) state.steered.delete(file);
  for (const [session, open] of state.pending) if (now - open.at > SETTLE_MS) state.pending.delete(session);
  state.impact = impact && impact.form === 'space' ? impact : impact === null ? null : state.impact;
  state.people = peopleOf(state, members, activity);
  state.files = filesOf(state, now);
  state.events = state.events.slice(-KEEP_EVENTS);
  state.toasts = state.toasts.filter((t) => t.until > now);
  state.first = false;
  return state;
}

/** The sentence for a warning this machine's hooks showed one of its agents, or null for one too quiet to show. */
function warned(state, w) {
  const agent = agentOf(state, [...state.you][0] ?? '', w.session, { start: true });
  const mine = w.other?.mine === true || (w.other?.login && state.you.has(w.other.login));
  const theirs = mine ? 'your other agent' : w.other?.login ? `${possessive(nameOf(state, w.other.login))} ${toolName(w.other.tool) ?? 'agent'}` : 'a teammate’s agent';
  const file = base(w.file);
  switch (w.level) {
    case 'active':
      return { kind: 'caught', text: `${agent} was about to edit ${file}. ${cap(theirs)} is in it.` };
    case 'stale':
      return { kind: 'caught', text: `${agent} was about to edit ${file}. ${cap(theirs)} changed it after your agent read it.` };
    case 'parallel':
      return { kind: 'caught', text: `${agent} was about to edit ${file}. ${cap(theirs)} is changing it on another branch.` };
    case 'claimed':
      return { kind: 'caught', text: `${agent} was about to edit ${file}. ${mine ? 'Your other agent' : w.other?.login ? nameOf(state, w.other.login) : 'A teammate'} claimed it.` };
    case 'recent':
      return { kind: 'heads-up', text: `${agent} was told ${theirs} changed ${file} a few minutes ago.` };
    default:
      return null;
  }
}

/** The agent a person has in a file now, by the tool's name, from the members list. */
function toolIn(members, login, file) {
  const m = (members?.members ?? []).find((x) => x.login === login);
  const s = (m?.sessions ?? []).find((x) => (x.files ?? []).some((f) => (typeof f === 'string' ? f : f?.file_path) === file));
  return s ? toolName(s.agent) : null;
}

/** For a collision gone: the teammate whose agent now works in another file, as a sentence's end. */
function whoMoved(state, members, collision, file) {
  for (const t of collision.theirs ?? []) {
    const m = (members?.members ?? []).find((x) => x.login === t.developer);
    const now = (m?.sessions ?? []).flatMap((s) => (s.files ?? []).map((f) => ({ f: typeof f === 'string' ? f : f?.file_path, s })));
    const elsewhere = now.find((x) => x.f && x.f !== file);
    if (elsewhere) return `${possessive(nameOf(state, t.developer))} ${toolName(elsewhere.s.agent) ?? 'agent'} moved to ${base(elsewhere.f)}.`;
  }
  return null;
}

/**
 * A colour slot for each person, kept for as long as the window is open so
 * nobody changes colour mid-session: the viewer is 0 (the brand blue), the
 * others in name order from 1.
 */
function colorPeople(state, members, activity) {
  const logins = new Set([...(members?.members ?? []).map((m) => m.login), ...(activity?.claims ?? []).map((c) => c?.developer)].filter(Boolean));
  const others = [...logins].filter((l) => !state.you.has(l) && !state.colors.has(l)).sort((a, b) => nameOf(state, a).localeCompare(nameOf(state, b)));
  for (const l of state.you) state.colors.set(l, 0);
  let next = Math.max(0, ...[...state.colors.values()]) + 1;
  for (const l of others) state.colors.set(l, next++);
}

/** The people strip: the viewer first, then everyone by name. No ranking. */
function peopleOf(state, members, activity) {
  let people;
  if (members?.members) {
    people = members.members.map((m) => ({
      login: m.login,
      name: nameOf(state, m.login),
      you: state.you.has(m.login),
      status: m.status ?? 'offline',
      agents: (m.sessions ?? []).map((s) => ({ session: s.id, tool: toolName(s.agent), files: (s.files ?? []).map((f) => (typeof f === 'string' ? f : f?.file_path)).filter(Boolean) })),
    }));
  } else {
    const by = new Map();
    for (const s of activity?.sessions ?? []) if (s && !s.ended) by.set(s.developer, [...(by.get(s.developer) ?? []), s]);
    people = [...by].map(([developer, sessions]) => ({
      login: developer,
      name: nameOf(state, developer),
      you: state.you.has(developer),
      status: sessions.some((s) => s.presence === 'active') ? 'working' : 'idle',
      agents: sessions.map((s) => ({ session: s.session_id, tool: state.tools.get(s.session_id) ?? null, files: (s.files ?? []).map((f) => (typeof f === 'string' ? f : f?.file_path)).filter(Boolean) })),
    }));
  }
  for (const p of people) {
    p.color = state.colors.get(p.login) ?? 0;
    for (const a of p.agents) {
      if (!a.session || state.numbers.has(a.session)) continue;
      const n = (state.nextNumber.get(p.login) ?? 0) + 1;
      state.nextNumber.set(p.login, n);
      state.numbers.set(a.session, n);
    }
  }
  return people.sort((a, b) => Number(b.you) - Number(a.you) || a.name.localeCompare(b.name));
}

/**
 * Every file someone is in or holds, with who is there: the agents in it, the
 * claim on it and its time left, whether two agents meet there, and whether an
 * agent came to it after a warning about another file.
 */
function filesOf(state, now) {
  const files = new Map();
  const at = (file) => {
    if (!files.has(file)) files.set(file, { path: file, dir: path.posix.dirname(file), occupants: [], claim: null, collision: state.collisions.has(file), steered: null });
    return files.get(file);
  };
  for (const p of state.people) {
    for (const a of p.agents) {
      // an agent's most recent files: the room shows where it is, not everywhere it has been
      for (const file of a.files.slice(0, 2)) {
        at(file).occupants.push({ login: p.login, name: p.you ? 'you' : p.name, you: p.you, color: p.color, tool: a.tool, n: p.agents.length > 1 ? state.numbers.get(a.session) ?? 0 : 0 });
      }
    }
  }
  for (const c of state.claims.values()) {
    for (const file of c.paths) {
      const f = at(file);
      if (f.claim) continue;
      f.claim = { login: c.developer, name: state.you.has(c.developer) ? 'you' : nameOf(state, c.developer), you: state.you.has(c.developer), color: state.colors.get(c.developer) ?? 0, task: c.task ?? null, created: c.created_ts ?? null, expires: c.expires_ts ?? null, merged: c.until === 'merged' };
    }
  }
  for (const file of state.collisions.keys()) at(file).collision = true;
  for (const [file, mark] of state.steered) if (mark.until >= now && files.has(file)) files.get(file).steered = mark.from;
  // an old claim with nobody in its file is intent from hours ago: counted under the room, not drawn in it
  state.quietClaims = 0;
  for (const [file, f] of files) {
    if (f.occupants.length || f.collision || !f.claim || (f.claim.created && now - f.claim.created < FRESH_CLAIM_MS)) continue;
    files.delete(file);
    state.quietClaims += 1;
  }
  for (const f of files.values()) if (!state.zones.includes(f.dir)) state.zones.push(f.dir);
  return [...files.values()];
}

/** "a.ts", "a.ts and b.ts", "a.ts, b.ts and 3 more". */
function listFiles(paths) {
  const names = paths.map(base);
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

function listNames(list) {
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}

export function clip(s, n) {
  const chars = [...String(s)];
  return chars.length > n ? `${chars.slice(0, Math.max(1, n - 1)).join('')}…` : String(s);
}
