// `agentmash watch`: a live full-screen panel that sits beside Codex in a split
// terminal. Left, the team and what each agent holds; right, what just
// happened, newest at the bottom. It is the screen an audience watches, so it
// is built to be read from the back of a room: few words, one accent colour,
// and the two things that matter (a collision, a switch) in bold white.
//
// No TUI library: the CLI has no dependencies and a panel of two columns of
// text does not need one. A frame is an array of lines, and only the lines
// that changed since the last frame are written, which is what keeps it from
// flickering on a projector.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dot, theme } from '../theme/theme.mjs';
import { compactMark } from '../theme/wordmark.mjs';
import { asName, names } from './launch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** How often the room is asked. Fast enough that a claim shows while the person is still saying it. */
const POLL_MS = 1500;
/** How many events the panel remembers; more than any screen shows. */
const KEEP_EVENTS = 200;

const AGENT_NAMES = { codex: 'Codex', claude: 'Claude Code', cursor: 'Cursor', copilot: 'Copilot' };
const agentName = (tool) => AGENT_NAMES[String(tool ?? '').toLowerCase()] ?? null;
const base = (file) => String(file).split('/').pop();
const clip = (s, n) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);

// ---------------------------------------------------------------- the model

/**
 * Whose agent, as a sentence starts: "Your agent", "Alim's agent". Names are
 * the short display names; the room's `you` list says which are the viewer's.
 */
function owner(developer, state) {
  if (state.you.has(developer)) return 'Your agent';
  const name = state.names.get(developer) ?? asName(developer);
  return `${name}${/s$/i.test(name) ? '’' : '’s'} agent`;
}

/**
 * Folds one reading of the room into the panel's state and returns it. The
 * state holds the people as they are now and the event sentences so far.
 *
 * Events come from three places, because the room keeps them in three:
 *   its log (a task taken, a file edited, a session ended), by id, so a
 *     sentence is written once however often the log is read;
 *   its claims, compared with the last reading, so a new claim is an event;
 *   its collisions, compared the same way, and highlighted.
 * A "switch" is a claim made within a minute of a collision or a held file by
 * the same person: that pairing is what the audience came to see, so it gets
 * its own sentence and the highlight.
 */
export function fold(state, reading, now = Date.now()) {
  const next = state ?? { space: null, you: new Set(), names: new Map(), people: [], events: [], seen: new Set(), claims: new Map(), collisions: new Set(), editing: new Map(), collidedAt: 0, tools: new Map(), tasks: new Map(), asked: null, first: true };
  const { members, activity, collisions } = reading;
  next.space = members?.label || members?.repo || activity?.label || next.space;
  next.you = new Set(Array.isArray(activity?.you) ? activity.you : []);
  for (const m of members?.members ?? []) {
    next.names.set(m.login, m.display_name || m.login);
    if (m.is_you) next.you.add(m.login);
  }
  // which agent a session is, from the tool its reports name ("codex:apply_patch"): the room's session rows do not say
  for (const e of activity?.events ?? []) {
    const named = agentName(String(e.tool ?? '').split(':')[0]);
    if (named && e.session_id) next.tools.set(e.session_id, named);
  }
  for (const d of activity?.developers ?? []) if (d?.developer && d.display_name) next.names.set(d.developer, d.display_name);
  for (const [login, name] of next.names) next.names.set(login, asName(name));
  next.people = peopleOf(members, activity, next);

  const add = (at, text, mark = false) => next.events.push({ at, text, mark });
  // on the first reading the log is history, not news: it seeds what we have seen and fills the column quietly
  const log = [...(activity?.events ?? [])].sort((a, b) => a.ts - b.ts);
  for (const e of log) {
    if (next.seen.has(e.id)) continue;
    next.seen.add(e.id);
    const who = owner(e.developer, next);
    if (e.event_type === 'edit' && e.file_path) {
      const key = `${e.session_id}:${e.file_path}`;
      // the first edit of a file in a session is the news; the tenth is not
      if (!next.editing.has(key)) {
        // and when it follows a catch, it is the switch: asked for a held file, now at work in another
        const asked = next.asked;
        if (!next.first && asked && !asked.switched && next.you.has(e.developer) && e.file_path !== asked.file && e.ts - asked.at < 5 * 60_000) {
          add(e.ts, `${who} switched to ${e.file_path} because ${owner(asked.developer, next).replace(/^Your/, 'your')} holds ${base(asked.file)}.`, true);
          next.asked = { ...asked, switched: true };
        } else add(e.ts, `${who} started editing ${e.file_path}.`);
      }
      next.editing.set(key, e.ts);
    } else if (e.event_type === 'prompt' && e.task_hint && !isTask(e.task_hint)) {
      // "yes" to a plan is a prompt to the room and not a task to an audience: the plan's own claims say what follows
    } else if (e.event_type === 'prompt' && e.task_hint) {
      next.tasks.set(e.session_id, e.task_hint);
      add(e.ts, `${who} took a task: “${clip(e.task_hint.replace(/^\$agentmash:/, '$'), 70)}”`);
      // The catch itself. When the viewer's agent is asked for a file a teammate's agent holds, the agent
      // stops before it edits, so no edit and no collision ever reach the room: the request is the only
      // trace. We read it here, from the task's own words against what teammates hold right now, so the
      // panel shows the moment and not just the quiet that follows it.
      if (!next.first && next.you.has(e.developer)) {
        const hit = heldByOthers(next, activity).find((h) => e.task_hint.includes(h.file) || new RegExp(`(^|[^\\w.-])${base(h.file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`).test(e.task_hint));
        // once per file while the matter is open: the follow-up prompt names the same file ("do not touch auth.ts")
        if (hit && !(next.asked && next.asked.file === hit.file && e.ts - next.asked.at < 5 * 60_000)) {
          next.asked = { ...hit, at: e.ts };
          add(e.ts, `Caught: ${who.replace(/^Your/, 'your')} was asked for ${hit.file}, which ${owner(hit.developer, next).replace(/^Your/, 'your')} holds.`, true);
        }
      }
    } else if (e.event_type === 'session_end') {
      add(e.ts, `${who} finished.`);
    }
  }

  const held = new Map();
  for (const c of activity?.claims ?? []) {
    if (!c || !Array.isArray(c.paths)) continue;
    held.set(String(c.id ?? `${c.developer}:${c.paths.join(',')}`), c);
  }
  const fresh = [...held].filter(([id]) => !next.claims.has(id)).map(([, c]) => c);
  const active = (collisions?.collisions ?? []).filter((c) => c && typeof c.file_path === 'string');
  const newCollisions = active.filter((c) => !next.collisions.has(c.file_path));

  if (!next.first) {
    if (newCollisions.length) next.collidedAt = now;
    for (const c of newCollisions) {
      const theirs = (c.theirs ?? []).map((t) => next.names.get(t.developer) ?? t.developer).filter(Boolean);
      add(now, `Collision on ${c.file_path}: your change meets ${theirs.length ? names(theirs.map((n) => `${n}’s`)) : 'a teammate’s'}.`, true);
    }
    for (const c of fresh) {
      const who = owner(c.developer, next);
      const what = c.paths.slice(0, 2).join(' and ') + (c.paths.length > 2 ? ` and ${c.paths.length - 2} more` : '');
      // a file someone else holds or is editing, in the same folder as this claim, within the last minute: a switch
      const blocker = [...next.claims.values()].find((o) => o.developer !== c.developer && o.paths.some((p) => c.paths.some((q) => path.dirname(p) === path.dirname(q))));
      // the other way a switch shows: the viewer's agent was asked for a held file a moment ago, and now claims another
      if (next.asked && !next.asked.switched && next.you.has(c.developer) && now - next.asked.at < 5 * 60_000 && !c.paths.includes(next.asked.file)) {
        add(now, `${who} switched to ${what} because ${owner(next.asked.developer, next).replace(/^Your/, 'your')} holds ${base(next.asked.file)}.`, true);
        next.asked = { ...next.asked, switched: true };
      } else if (blocker && next.you.has(c.developer) && now - next.collidedAt < 60_000) {
        add(now, `${who} switched to ${what} because ${owner(blocker.developer, next).replace(/^Your/, 'your')} holds ${base(blocker.paths[0])}.`, true);
      } else {
        add(now, `${who} claimed ${what}${c.task ? ` for “${clip(c.task, 48)}”` : ''}.`);
      }
    }
    for (const [id, c] of next.claims) if (!held.has(id)) add(now, `${owner(c.developer, next)} released ${base(c.paths[0])}${c.paths.length > 1 ? ` and ${c.paths.length - 1} more` : ''}.`);
  }
  next.claims = held;
  next.collisions = new Set(active.map((c) => c.file_path));
  next.events = next.events.slice(-KEEP_EVENTS);
  next.first = false;
  return next;
}

/** Whether a prompt's words are a task. A bare yes, ok or go on answers a question and names no work. */
const isTask = (text) => text.trim().length > 12 && !/^(yes|ok|okay|go|go on|go ahead|continue|proceed|run it|do it|да|давай)[\s.!]*$/i.test(text.trim());

/** Every file someone other than the viewer holds now: by a claim, or by an agent of theirs that is at work in it. */
function heldByOthers(state, activity) {
  const held = [];
  for (const c of activity?.claims ?? []) if (c && !state.you.has(c.developer)) for (const file of c.paths ?? []) held.push({ file, developer: c.developer });
  for (const s of activity?.sessions ?? []) {
    if (!s || s.ended || state.you.has(s.developer)) continue;
    for (const f of s.files ?? []) {
      const file = typeof f === 'string' ? f : f?.file_path;
      if (file && !held.some((h) => h.file === file)) held.push({ file, developer: s.developer });
    }
  }
  return held;
}

/** The left column's people: from the members list when we have it, else from who reported work. The viewer first. */
function peopleOf(members, activity, state) {
  const claimsBy = new Map();
  for (const c of activity?.claims ?? []) claimsBy.set(c.developer, [...(claimsBy.get(c.developer) ?? []), ...(c.paths ?? [])]);
  let people;
  if (members?.members) {
    people = members.members.map((m) => ({
      login: m.login,
      name: asName(m.display_name || m.login),
      you: m.is_you === true,
      status: m.status ?? 'offline',
      agents: (m.sessions ?? []).map((s) => ({ agent: agentName(s.agent), branch: s.branch, task: s.intent, files: s.files ?? [], session: s.id })),
    }));
  } else {
    const by = new Map();
    for (const s of activity?.sessions ?? []) if (!s.ended) by.set(s.developer, [...(by.get(s.developer) ?? []), s]);
    people = [...by].map(([developer, sessions]) => ({
      login: developer,
      name: state.names.get(developer) ?? asName(developer),
      you: state.you.has(developer),
      status: sessions.some((s) => s.presence === 'active') ? 'working' : 'idle',
      // the room's own session rows name a file as an object with its path; a members row names it as the path alone
      agents: sessions.map((s) => ({ agent: state.tools.get(s.session_id) ?? null, session: s.session_id, branch: s.git_branch, task: s.task_hint, files: (s.files ?? []).map((f) => (typeof f === 'string' ? f : f?.file_path)).filter(Boolean) })),
    }));
  }
  for (const p of people) {
    p.holds = [...new Set(claimsBy.get(p.login) ?? [])];
    // each claim is a piece of work with its own sentence and files: for a plan run by subagents these are the
    // subagents, which the room otherwise shows as one session of one person
    p.pieces = (activity?.claims ?? []).filter((c) => c.developer === p.login && Array.isArray(c.paths)).map((c) => ({ task: c.task, files: c.paths }));
    for (const a of p.agents) if (a.session && state.tasks.has(a.session)) a.task = state.tasks.get(a.session);
  }
  const rank = { working: 0, online: 1, idle: 2, offline: 3 };
  return people.sort((a, b) => Number(b.you) - Number(a.you) || (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- the frame

function wrapTo(text, width, max = 99) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    const w = word.length > width ? clip(word, width) : word;
    if (line && line.length + 1 + w.length > width) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  if (lines.length > max) return [...lines.slice(0, max - 1), clip(`${lines[max - 1]} …`, width)];
  return lines;
}

/** A file path cut to fit from the left, so the file's own name is what stays. */
const tail = (file, width) => (file.length > width ? `…${file.slice(file.length - width + 1)}` : file);

const clock = (ts) => new Date(ts).toTimeString().slice(0, 5);

/**
 * The whole screen as lines of exactly `rows` entries, each `{ plain, painted }`
 * so tests read the words and the terminal gets the colour.
 *
 * Nothing is framed. The two columns are held apart by space, the header is
 * the wordmark and the space's name with one sentence under it, and colour is
 * spent on three things only: the blue of a file someone holds, the white of
 * a name, and the amber mark beside a collision or a switch.
 */
export function frame(state, { columns = 100, rows = 30, t = theme() } = {}) {
  const width = Math.max(60, columns);
  const left = Math.min(44, Math.max(30, Math.floor(width * 0.38)));
  const gap = 3;
  const right = width - 2 - left - gap;
  const out = [];
  const push = (plain = '', painted = plain) => out.push({ plain, painted });

  const others = state.people.filter((p) => !p.you && (p.status === 'working' || p.status === 'online'));
  const agents = others.reduce((n, p) => n + p.agents.length, 0);
  const team = !state.people.length
    ? 'Nobody has reported work here yet.'
    : others.length
      ? `${names(others.map((p) => p.name))} ${others.length === 1 ? 'is' : 'are'} online with ${agents} agent${agents === 1 ? '' : 's'}`
      : 'Nobody else is online right now';
  const meets = state.collisions.size ? `, and ${state.collisions.size} file${state.collisions.size === 1 ? ' is' : 's are'} in collision.` : state.people.length ? ', and there are no collisions.' : '';
  push();
  const space = state.space ?? 'your space';
  push(`  agentmash  ${space}`, `  ${compactMark(t.depth)}${t.depth ? '\x1b[0m' : ''}  ${t.white(t.bold(space))}`);
  push(`  ${team}${meets}`, `  ${t.muted(`${team}${meets}`)}`);
  push();

  // left column: people, their agents, and the files they hold
  const L = [];
  const l = (plain = '', painted = plain) => L.push({ plain, painted });
  for (const p of state.people) {
    const name = p.you ? `${p.name} (you)` : p.name;
    l(`${p.status === 'offline' ? '○' : '●'} ${name}  ${p.status}`, `${dot(p.status, t)} ${t.white(t.bold(clip(name, left - 12)))}  ${t.muted(p.status)}`);
    const pieces = p.pieces ?? [];
    for (const a of p.agents.slice(0, 3)) {
      const label = clip(`${a.agent ?? 'Agent'}${a.branch ? ` on ${a.branch}` : ''}`, left - 2);
      l(`  ${label}`, `  ${t.white(label)}`);
      const task = a.task ? `“${a.task.replace(/^\$agentmash:/, '$')}”` : 'No task said yet.';
      for (const line of wrapTo(task, left - 2, 2)) l(`  ${line}`, `  ${t.muted(line)}`);
      // with claimed pieces below, the files are listed there, each under the piece that owns it
      if (pieces.length) continue;
      // a file the person has claimed is the brand blue; one an agent only touched is the lighter tint
      for (const f of a.files.slice(0, 3)) l(`  ${tail(f, left - 2)}`, `  ${(p.holds.includes(f) ? t.blue : t.blueLight)(tail(f, left - 2))}`);
      if (a.files.length > 3) l(`  and ${a.files.length - 3} more`, `  ${t.muted(`and ${a.files.length - 3} more`)}`);
    }
    if (p.agents.length > 3) l(`  and ${p.agents.length - 3} more agents`, `  ${t.muted(`and ${p.agents.length - 3} more agents`)}`);
    // file ownership, piece by piece: what a plan promised, shown as it is claimed
    for (const piece of pieces.slice(0, 4)) {
      if (piece.task && !(p.agents.length === 1 && p.agents[0].task === piece.task)) for (const line of wrapTo(piece.task, left - 4, 1)) l(`  · ${line}`, `  ${t.muted('·')} ${t.white(line)}`);
      for (const f of piece.files.slice(0, 3)) l(`    ${tail(f, left - 4)}`, `    ${t.blue(tail(f, left - 4))}`);
      if (piece.files.length > 3) l(`    and ${piece.files.length - 3} more`, `    ${t.muted(`and ${piece.files.length - 3} more`)}`);
    }
    if (pieces.length > 4) l(`  and ${pieces.length - 4} more pieces`, `  ${t.muted(`and ${pieces.length - 4} more pieces`)}`);
    l();
  }

  // right column: events, newest at the bottom, as many as fit
  const R = [];
  const body = rows - out.length - 1;
  for (const e of state.events) {
    const lines = wrapTo(e.text, right - (e.mark ? 9 : 7));
    lines.forEach((line, i) => {
      const time = i === 0 ? clock(e.at) : '     ';
      if (e.mark) R.push({ plain: `${time}  ${i === 0 ? '▲' : ' '} ${line}`, painted: `${t.muted(time)}  ${i === 0 ? t.warn('▲') : ' '} ${t.white(t.bold(line))}` });
      else R.push({ plain: `${time}  ${line}`, painted: `${t.muted(time)}  ${line}` });
    });
  }
  const shownR = R.slice(-Math.max(1, body));
  if (!shownR.length) shownR.push({ plain: 'Waiting for the first event.', painted: t.muted('Waiting for the first event.') });

  for (let i = 0; i < body; i++) {
    const a = L[i] ?? { plain: '', painted: '' };
    const b = shownR[i] ?? { plain: '', painted: '' };
    const pad = ' '.repeat(Math.max(0, left - [...a.plain].length) + gap);
    push(`  ${a.plain}${pad}${b.plain}`.trimEnd(), `  ${a.painted}${pad}${b.painted}`);
  }
  while (out.length < rows) push();
  return out.slice(0, rows);
}

// ---------------------------------------------------------------- the loop

/** Writes only the lines that changed since the last frame, each cleared to its end. */
function paint(stream, lines, last) {
  let buf = '';
  lines.forEach((line, i) => {
    if (last[i] !== line.painted) buf += `\x1b[${i + 1};1H${line.painted}\x1b[K`;
  });
  if (buf) stream.write(buf);
  return lines.map((l) => l.painted);
}

/**
 * Runs the panel until Ctrl-C or q. `read()` gives one reading of the room; a
 * reading that fails is skipped without a word, since the next one is a second
 * and a half away and a red line on stage helps nobody.
 */
export async function watch({ read, stream = process.stdout, stdin = process.stdin, env = process.env, interval = POLL_MS, once = false }) {
  const t = theme(stream, env);
  let state = null;
  let last = [];
  const draw = () => {
    if (!state) return;
    const lines = frame(state, { columns: stream.columns || 100, rows: stream.rows || 30, t });
    if (!stream.isTTY) {
      // piped: one plain frame, no cursor movement
      stream.write(lines.map((l) => l.plain).join('\n').trimEnd() + '\n');
      return;
    }
    last = paint(stream, lines, last);
  };
  const tick = async () => {
    try {
      state = fold(state, await read());
    } catch {
      // the next tick asks again
    }
    draw();
  };

  if (once || !stream.isTTY) {
    await tick();
    if (!state) stream.write('  We could not reach the agentmash server, so there is nothing to show yet.\n');
    return;
  }
  stream.write('\x1b[?1049h\x1b[?25l\x1b[2J');
  let done;
  const stopped = new Promise((resolve) => (done = resolve));
  const restore = () => stream.write('\x1b[?25h\x1b[?1049l');
  const onResize = () => {
    last = [];
    stream.write('\x1b[2J');
    draw();
  };
  stream.on('resize', onResize);
  if (stdin.isTTY) {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', (key) => {
      if (key[0] === 3 || key[0] === 0x71) done();
    });
  }
  process.once('SIGINT', done);
  process.once('SIGTERM', done);
  await tick();
  const timer = setInterval(tick, interval);
  await stopped;
  clearInterval(timer);
  stream.off('resize', onResize);
  if (stdin.isTTY) {
    stdin.setRawMode(false);
    stdin.pause();
  }
  restore();
}

/**
 * A recorded stream for `--demo`: readings with the delay before each, played
 * in a loop. It is the fallback for a venue with no network, and says so in
 * the file's own name; the panel itself draws it exactly as it draws a room.
 */
export function demoReader(file = path.join(HERE, 'watch-demo.json')) {
  const steps = JSON.parse(fs.readFileSync(file, 'utf8'));
  let i = -1;
  const stamped = new Map();
  return {
    interval: 1200,
    read: async () => {
      i = Math.min(i + 1, steps.length - 1);
      // the recording keeps no clock: an event is stamped when it is first played, so the times on screen are now
      for (const e of steps[i].activity.events) e.ts = stamped.get(e.id) ?? (stamped.set(e.id, Date.now()), stamped.get(e.id));
      return steps[i];
    },
  };
}
