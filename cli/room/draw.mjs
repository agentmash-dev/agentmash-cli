// `agentmash room`: the screen. Your space is drawn as one room: its walls
// with the space's name on them and a door, and inside, a corner for each
// folder someone works in, with its files as desks and each agent sitting at
// the file it is in, in its person's colour. Under the room stands the last
// thing agentmash did, as a card, lit while it is new; under the card, the
// moments before it, one short line each. Everything sits in a centred
// column, so the window reads the same at any size.
//
// The screen is a grid of cells, each a character with a colour, so every
// frame comes out as lines of exactly the terminal's width: `plain` for tests
// and pipes, `painted` for the terminal. Characters are single-width ones
// every monospace font has.

import { GRADIENT, RESET, TOKENS, fg, mix } from '../theme/theme.mjs';
import { clip } from './model.mjs';

/** People's colours: the viewer in the brand blue, everyone else in the order the model gave them. */
export const PEOPLE = [TOKENS.blue, [0x2d, 0xd4, 0xbf], [0xf4, 0x72, 0xb6], [0xa3, 0xe6, 0x35], [0xa7, 0x8b, 0xfa], [0x38, 0xbd, 0xf8]];
/** The room's walls, a step brighter than the corners inside it, which are a step brighter than the background. */
const WALL = [0x5a, 0x63, 0x70];
const BORDER = [0x34, 0x3b, 0x45];
const FAINT = [0x5f, 0x67, 0x73];

/** The moments that are agentmash's doing, and the one honest outcome beside them: its mark, its word, its colour, its card's title. */
export const MOMENTS = {
  caught: { mark: '▲', word: 'caught', color: TOKENS.warn, title: 'agentmash caught it' },
  steered: { mark: '↪', word: 'steered', color: TOKENS.ok, title: 'steered away' },
  'went-ahead': { mark: '→', word: 'went ahead', color: TOKENS.muted, title: 'went ahead' },
  split: { mark: '⇉', word: 'split', color: TOKENS.blueLight, title: 'work split' },
  collision: { mark: '▲', word: 'collision', color: TOKENS.warn, title: 'two agents, one file' },
  settled: { mark: '✓', word: 'settled', color: TOKENS.ok, title: 'settled' },
};

const SHORT_TOOL = { 'Claude Code': 'Claude', 'Gemini CLI': 'Gemini' };
const base = (file) => String(file).split('/').pop();
const len = (s) => [...String(s)].length;
const clock = (ts) => new Date(ts).toTimeString().slice(0, 5);
const width = (pieces) => pieces.reduce((n, [t]) => n + len(t), 0);

// ---------------------------------------------------------------- the grid

class Grid {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.cells = Array.from({ length: height }, () => Array.from({ length: width }, () => ({ ch: ' ', color: null, bold: false })));
  }
  /** Writes text from x on row y, clipped to the grid; returns the x after it. */
  put(x, y, text, color = null, bold = false) {
    if (y < 0 || y >= this.height) return x + len(text);
    for (const ch of String(text)) {
      if (x >= 0 && x < this.width) this.cells[y][x] = { ch, color, bold };
      x += 1;
    }
    return x;
  }
  /** A run of styled pieces, [text, color, bold], one after the other. */
  runs(x, y, pieces) {
    for (const [text, color, bold] of pieces) x = this.put(x, y, text, color, bold);
    return x;
  }
  clear(x, y, w, h) {
    for (let r = y; r < y + h; r++) this.put(x, r, ' '.repeat(Math.max(0, w)));
  }
  lines(depth) {
    return this.cells.map((row) => {
      const plain = row.map((c) => c.ch).join('').trimEnd();
      if (!depth) return { plain, painted: plain };
      let painted = '';
      let style = '';
      for (const c of row) {
        const next = c.ch === ' ' ? '' : `${c.bold ? 1 : 0}|${c.color ?? ''}`;
        if (next !== style && c.ch !== ' ') {
          painted += RESET + (c.bold ? '\x1b[1m' : '') + (c.color ? fg(c.color, depth) : '');
          style = next;
        }
        painted += c.ch;
      }
      return { plain, painted: `${painted.trimEnd()}${RESET}` };
    });
  }
}

// ---------------------------------------------------------------- the frame

/** How many earlier moments stand under the card. */
const HISTORY = 5;
const MAX_DESKS = 4;

/**
 * The whole screen as exactly `rows` lines, each `{ plain, painted }`. `now`
 * moves the card from lit to standing, so a frame drawn twice at the same
 * moment is the same frame.
 */
export function frame(state, { columns = 110, rows = 32, depth = 0, now = Date.now(), cabinet = 'agentmash.dev/app', keys = null } = {}) {
  const W = Math.max(64, columns);
  const H = Math.max(18, rows);
  const g = new Grid(W, H);
  const CW = Math.min(W - 4, 100);
  const left = Math.floor((W - CW) / 2);

  const moments = state.events.filter((e) => MOMENTS[e.kind]);
  const last = moments.at(-1) ?? null;
  const cardH = cardHeight(last, CW);
  // the room comes first, then the card, then the week's numbers, then the moments before the last (up to five)
  const fit = (week) => {
    const footerH = week ? 3 : 1;
    const fixed = 2 + 1 + 1 + cardH + 1 + footerH;
    const plan = roomPlan(state, CW, H - fixed);
    return { week, fixed, plan };
  };
  let { week, fixed, plan } = fit(Boolean(state.impact));
  if (week && plan.hidesAll) ({ week, fixed, plan } = fit(false));
  const history = Math.max(0, Math.min(HISTORY, H - fixed - plan.height));
  const total = fixed + plan.height + history;
  // centred once for a window's size, then held there while it fits, so a desk sitting down does not move the whole room
  const size = `${W}x${H}`;
  if (state.anchor?.size !== size) state.anchor = { size, top: Math.max(0, Math.floor((H - total) / 2)) };
  let y = Math.max(0, Math.min(state.anchor.top, H - total));
  state.anchor.top = y;

  header(g, state, { left, width: CW, y });
  y += 3;
  plan.draw(g, left, y);
  y += plan.height + 1;
  const lit = state.toasts.find((t) => last && t.id === last.id && t.until > now) ?? null;
  y = card(g, last, { x: left, y, width: CW, now, lit });
  feed(g, moments.filter((e) => e !== last).reverse().slice(0, history), { x: left, y, width: CW });
  y += history + 1;
  footer(g, week ? state.impact : null, { left, width: CW, y, keys: keys ?? [['q', 'close'], ['o', cabinet.replace(/^https?:\/\//, '')]] });
  return g.lines(depth);
}

/** A line of pieces, centred in the column. */
function centred(g, pieces, { left, width: w, y }) {
  g.runs(left + Math.max(0, Math.floor((w - width(pieces)) / 2)), y, fitRuns(pieces, w));
}

function header(g, state, { left, width: w, y }) {
  const word = 'agentmash';
  const mark = [...word].map((ch, i) => [ch, mix(GRADIENT, i / (word.length - 1)), true]);
  centred(g, [...mark, ...(state.demo ? [['   recorded demo', FAINT]] : [])], { left, width: w, y });

  // the people, the viewer first: each dot's colour is the key to who sits where in the room
  const people = [];
  for (const p of state.people) {
    if (people.length) people.push(['    ']);
    const away = p.status === 'offline';
    people.push([away ? '○' : '●', away ? FAINT : PEOPLE[p.color % PEOPLE.length]], [` ${p.name}${p.you ? ' (you)' : ''}`, away ? TOKENS.muted : TOKENS.white]);
    if (p.agents.length) people.push([`  ${p.agents.length} agent${p.agents.length === 1 ? '' : 's'}`, TOKENS.muted]);
  }
  if (!people.length) people.push(['Nobody has reported work here yet.', TOKENS.muted]);
  centred(g, people, { left, width: w, y: y + 1 });
}

// ---------------------------------------------------------------- the room

/** One file as its desk: a mark, the name, and who is at it, in full and, for a narrow corner, by name alone. */
function desk(file) {
  const mine = file.claim?.you || file.occupants.some((o) => o.you);
  const name = [
    file.collision ? ['▲ ', TOKENS.warn, true] : file.steered ? ['↪ ', TOKENS.ok, true] : ['  '],
    [base(file.path), file.collision ? TOKENS.warn : file.occupants.length ? TOKENS.white : TOKENS.muted, file.collision || mine],
  ];
  const who = [];
  const short = [];
  file.occupants.slice(0, 2).forEach((o, i) => {
    if (i) {
      who.push(['   ']);
      short.push(['  ']);
    }
    const tool = o.tool ? SHORT_TOOL[o.tool] ?? o.tool : 'agent';
    who.push(['●', PEOPLE[o.color % PEOPLE.length]], [` ${o.name}`, TOKENS.white], [` · ${tool}${o.n ? ` ${o.n}` : ''}`, TOKENS.muted]);
    short.push(['●', PEOPLE[o.color % PEOPLE.length]], [` ${o.name}`, TOKENS.white]);
  });
  if (file.occupants.length > 2) {
    who.push([`  +${file.occupants.length - 2}`, TOKENS.muted]);
    short.push([` +${file.occupants.length - 2}`, TOKENS.muted]);
  }
  // claimed and nobody in it yet: the claimer's hollow dot
  if (!file.occupants.length && file.claim) {
    const held = [['○', PEOPLE[file.claim.color % PEOPLE.length]], [` ${file.claim.name}`, TOKENS.muted]];
    who.push(...held);
    short.push(...held);
  }
  return { name, who, short };
}

/**
 * The folders, in the order they first had someone in them: a corner never
 * moves while the window is open, and a collision shows by its edge turning
 * amber, not by moving it.
 */
function cornersOf(state) {
  const by = new Map();
  for (const f of state.files) by.set(f.dir, [...(by.get(f.dir) ?? []), f]);
  const seen = (dir) => {
    const i = (state.zones ?? []).indexOf(dir);
    return i < 0 ? Infinity : i;
  };
  return [...by]
    .sort(([a], [b]) => seen(a) - seen(b) || a.localeCompare(b))
    .map(([dir, files]) => {
      const sorted = files.sort((a, b) => base(a.path).localeCompare(base(b.path)));
      return {
        dir: dir === '.' ? 'repository root' : dir,
        desks: sorted.slice(0, MAX_DESKS).map(desk),
        more: Math.max(0, sorted.length - MAX_DESKS),
        hot: files.some((f) => f.collision),
        keep: files.some((f) => f.collision) ? 0 : files.some((f) => f.occupants.some((o) => o.you) || f.claim?.you) ? 1 : 2,
      };
    });
}

/**
 * The room at a width, in at most `height` rows: its walls, and inside them
 * the corners in a centred grid of equal columns, a row's corners of equal
 * height. When it does not fit, the air inside the walls goes first, then the
 * quietest corners (no collision, none of the viewer's agents), and a line
 * inside says which. Returns its height and how to draw it.
 */
function roomPlan(state, w, height) {
  const inner = w - 2;
  const gap = 3;
  const cols = inner >= 70 ? 2 : 1;
  const cw = Math.min(48, Math.floor((inner - 6 - gap * (cols - 1)) / cols));
  const gridW = cols * cw + gap * (cols - 1);
  // one way of saying who sits where for the whole room: with the tools when every desk has room for them, else by name
  const room = cw - 4;
  const corners = cornersOf(state);
  const fits = (d, right) => width(d.name) + (right.length ? 2 + width(right) : 0) <= room;
  const full = corners.every((c) => c.desks.every((d) => fits(d, d.who)));
  const all = corners.map((c) => {
    let lines = 0;
    for (const d of c.desks) {
      d.right = full ? d.who : d.short;
      d.oneLine = fits(d, d.right);
      lines += d.oneLine ? 1 : 2;
    }
    return { ...c, h: Math.max(1, lines) + (c.more ? 1 : 0) + 2 };
  });
  const layout = (corners, air) => {
    const rows = [];
    for (let i = 0; i < corners.length; i += cols) rows.push(corners.slice(i, i + cols));
    const hidden = all.length - corners.length;
    const notes = (hidden ? 1 : 0) + (state.quietClaims ? 1 : 0) + (!all.length ? 1 : 0);
    const body = rows.reduce((n, r) => n + Math.max(...r.map((c) => c.h)), 0) + Math.max(0, rows.length - 1) + (notes ? (rows.length ? 1 : 0) + notes : 0);
    return { rows, air, corners, height: 2 + 2 * air + Math.max(1, body) };
  };
  let plan = layout(all, 1);
  if (plan.height > height) plan = layout(all, 0);
  while (plan.height > height && plan.corners.length) {
    const shown = plan.corners;
    const drop = shown.reduce((worst, c, i) => (c.keep >= shown[worst].keep ? i : worst), 0);
    plan = layout(shown.filter((_, i) => i !== drop), 0);
  }
  const hidden = all.filter((c) => !plan.corners.includes(c));
  return {
    height: plan.height,
    hidesAll: all.length > 0 && plan.corners.length === 0,
    draw(g, x, y) {
      walls(g, x, y, w, plan.height, state.space ?? 'your space');
      let r = y + 1 + plan.air;
      const quiet = state.quietClaims ? [[`${state.quietClaims}${all.length ? ' more' : ''} file${state.quietClaims === 1 ? '' : 's'} claimed, nobody in ${state.quietClaims === 1 ? 'it' : 'them'} now`, FAINT]] : null;
      if (!all.length) {
        centred(g, [['Nobody is in a file right now.', TOKENS.muted]], { left: x + 1, width: inner, y: r });
        if (quiet) centred(g, quiet, { left: x + 1, width: inner, y: r + 1 });
        return;
      }
      const gx = x + 1 + Math.floor((inner - gridW) / 2);
      for (const row of plan.rows) {
        const h = Math.max(...row.map((c) => c.h));
        // a row of one corner sits in the middle of the room
        const rx = row.length < cols ? x + 1 + Math.floor((inner - cw) / 2) : gx;
        row.forEach((c, i) => corner(g, c, rx + i * (cw + gap), r, cw, h));
        r += h + 1;
      }
      if (hidden.length) {
        const line = `+ ${hidden.length} more: ${hidden.map((c) => c.dir).join(', ')}`;
        centred(g, [[clip(line, inner - 6), FAINT]], { left: x + 1, width: inner, y: r });
        r += 1;
      }
      if (quiet) centred(g, quiet, { left: x + 1, width: inner, y: r });
    },
  };
}

/** The room's walls: doubled, the space's name set into the top one, a door in the bottom one. */
function walls(g, x, y, w, h, name) {
  const title = ` ${clip(name, w - 12)} `;
  const side = w - 2 - len(title);
  const a = Math.floor(side / 2);
  g.put(x, y, `╔${'═'.repeat(a)}`, WALL);
  g.put(x + 1 + a, y, title, TOKENS.white, true);
  g.put(x + 1 + a + len(title), y, `${'═'.repeat(side - a)}╗`, WALL);
  for (let r = y + 1; r < y + h - 1; r++) {
    g.put(x, r, '║', WALL);
    g.put(x + w - 1, r, '║', WALL);
  }
  const door = 8;
  const b = Math.floor((w - 2 - door) / 2);
  g.put(x, y + h - 1, `╚${'═'.repeat(b)}╛${' '.repeat(door - 2)}╘${'═'.repeat(w - 2 - b - door)}╝`, WALL);
}

/** One folder's corner: a thin rounded edge, its name on it, its desks inside. */
function corner(g, c, x, y, w, h) {
  const color = c.hot ? TOKENS.warn : BORDER;
  const name = clip(c.dir, w - 6);
  const slash = name.lastIndexOf('/');
  g.put(x, y, '╭─ ', color);
  if (slash > 0) {
    g.put(x + 3, y, name.slice(0, slash + 1), TOKENS.muted);
    g.put(x + 4 + slash, y, name.slice(slash + 1), TOKENS.white, true);
  } else g.put(x + 3, y, name, TOKENS.white, true);
  g.put(x + 3 + len(name), y, ` ${'─'.repeat(Math.max(0, w - len(name) - 5))}╮`, color);
  for (let r = y + 1; r < y + h - 1; r++) {
    g.put(x, r, '│', color);
    g.put(x + w - 1, r, '│', color);
  }
  g.put(x, y + h - 1, `╰${'─'.repeat(w - 2)}╯`, color);
  const inner = w - 4;
  let r = y + 1;
  for (const d of c.desks) {
    g.runs(x + 2, r, fitRuns(d.name, inner));
    if (d.right.length) {
      if (d.oneLine) g.runs(x + 2 + inner - width(d.right), r, d.right);
      else g.runs(x + 4, ++r, fitRuns(d.right, inner - 2));
    }
    r += 1;
  }
  if (c.more) g.put(x + 4, r, `+ ${c.more} more`, FAINT);
}

/** Pieces cut to a width, the last one ending in an ellipsis when it had to be cut. */
function fitRuns(pieces, w) {
  const out = [];
  let left = w;
  for (const [t, c, bold] of pieces) {
    if (left <= 0) break;
    const text = len(t) > left ? clip(t, left) : t;
    out.push([text, c, bold]);
    left -= len(text);
  }
  return out;
}

// ---------------------------------------------------------------- the card and the moments

function cardHeight(moment, w) {
  if (!moment) return 3;
  return 2 + wrap(moment.text, w - 4, 2).length + Math.min(3, (moment.pieces ?? []).length);
}

/**
 * The last thing agentmash did, always in the same place under the room. Lit
 * in its colour while it is new, its bottom edge running down as it settles;
 * after that it stands, quieter, until the next one. Returns the row after it.
 */
function card(g, moment, { x, y, width: w, now, lit }) {
  const k = moment ? MOMENTS[moment.kind] : null;
  const edge = lit ? k.color : BORDER;
  const title = moment ? [[` ${k.mark} `, k.color, true], [`${k.title} `, lit ? k.color : TOKENS.muted, lit]] : [[' agentmash ', TOKENS.muted]];
  const when = moment ? ` ${clock(moment.at)} ` : '';
  g.put(x, y, '╭─', edge);
  const after = g.runs(x + 2, y, title);
  g.put(after, y, '─'.repeat(Math.max(0, x + w - 2 - len(when) - after)), edge);
  if (when) g.put(x + w - 2 - len(when), y, when, FAINT);
  g.put(x + w - 2, y, '─╮', edge);
  let r = y + 1;
  const line = (pieces) => {
    g.put(x, r, '│', edge);
    g.runs(x + 2, r, fitRuns(pieces, w - 4));
    g.put(x + w - 1, r, '│', edge);
    r += 1;
  };
  if (!moment) line([['Nothing to step in on yet.', TOKENS.muted]]);
  else {
    for (const b of wrap(moment.text, w - 4, 2)) line([[b, TOKENS.white, lit]]);
    for (const p of (moment.pieces ?? []).slice(0, 3)) line([[`  · ${p}`, TOKENS.muted]]);
  }
  const share = lit ? Math.max(0, Math.min(1, (lit.until - now) / Math.max(1, lit.until - (lit.from ?? now)))) : 0;
  const run = Math.round((w - 2) * share);
  g.put(x, r, '╰', edge);
  g.put(x + 1, r, '─'.repeat(run), k?.color ?? BORDER);
  g.put(x + 1 + run, r, '─'.repeat(w - 2 - run), BORDER);
  g.put(x + w - 1, r, '╯', edge);
  return r + 1;
}

/** The moments before the last, newest first, one line each, cut to the column. */
function feed(g, moments, { x, y, width: w }) {
  const textAt = x + 21;
  moments.forEach((e, i) => {
    const k = MOMENTS[e.kind];
    g.put(x + 2, y + i, clock(e.at), FAINT);
    g.put(x + 9, y + i, k.mark, k.color);
    g.put(x + 11, y + i, k.word, k.color);
    g.put(textAt, y + i, clip(e.text, x + w - 2 - textAt), TOKENS.muted);
  });
}

function footer(g, impact, { left, width: w, y, keys }) {
  if (impact) {
    const t = impact.totals ?? {};
    const warnings = Object.values(t.warnings ?? {}).reduce((n, v) => n + (Number(v) || 0), 0);
    const days = impact.window ? Math.round((Date.parse(impact.window.until) - Date.parse(impact.window.since)) / 86_400_000) : 7;
    const n = (v) => [String(v ?? 0), TOKENS.white, true];
    const m = (text) => [text, TOKENS.muted];
    const when = days === 7 ? 'this week' : `last ${days} days`;
    // the contract's words in every form; a narrow window gets the tighter one
    const forms = [
      [m(`${when}   `), n(warnings), m(' warnings before edits  ·  '), n(t.steered), m(' steered away  ·  '), n(t.proceeded), m(' went ahead  ·  '), n(t.pending), m(' still open')],
      [n(warnings), m(' warnings before edits, '), n(t.steered), m(' steered away, '), n(t.proceeded), m(' went ahead, '), n(t.pending), m(' still open')],
      [n(warnings), m(' warnings before edits, '), n(t.steered), m(' steered away')],
    ];
    centred(g, forms.find((f) => width(f) <= w) ?? forms.at(-1), { left, width: w, y });
    y += 2;
  }
  // the keys, each its letter and what it does
  const pieces = keys.flatMap(([key, said], i) => [...(i ? [['      ']] : []), [key, TOKENS.white, true], [` ${said}`, TOKENS.muted]]);
  centred(g, pieces, { left, width: w, y });
}

function wrap(text, w, max = 99) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    const piece = len(word) > w ? clip(word, w) : word;
    if (line && len(line) + 1 + len(piece) > w) {
      lines.push(line);
      line = piece;
    } else line = line ? `${line} ${piece}` : piece;
  }
  if (line) lines.push(line);
  if (lines.length > max) return [...lines.slice(0, max - 1), clip(`${lines[max - 1]} …`, w)];
  return lines;
}
