// 08 · with agentmash (Figma 61:356): the collisions agentmash flagged before
// they reached a merge, a heads-up between the person's two biggest agents,
// then a tile per number above zero (chat mentions, subagents, hours).
//
// Collisions are 0 for most people and agentmash is null when the machine is
// not signed in: then the story leads with the subagents the person's agents
// launched and shows the most launched kinds where the heads-up was. The
// design's "tokens saved" tile has no data behind it; hours with agents takes
// its place, its bars drawn without a with/without claim.
//
// Motion: the big number counts up; the two agents' bands reach in from the
// tile's edges with their logos, the agentmash mark pops between them in its
// light and the heads-up chip pops above it; then the tiles of the row rise one
// after another, their art playing (chat bubbles sliding in one by one, the
// subagent grid filling in a wave, the hours bar growing) as their numbers
// count. The mark breathes and the chip floats from then on.

import { C, art, commas, esc, footer, footerX, logo, logoTile, motion, noun, scaled, short, story, storyX, text, tile } from './kit.mjs';

export const key = 'agentmash';
export const w = 1080;
export const h = 1920;
export const label = 'with agentmash';

const DIM = 'rgba(255,255,255,0.65)';
const LABEL = 'rgba(255,255,255,0.75)';
const ROW_Y = 1085.82;
const ROW_H = 492.182;
const MID_Y = 579.64;

// The entrance, in ms after the story opens.
const T = { hero: 0, lead: 120, number: 200, line: 560, mid: 90, sides: 380, mark: 700, chip: 900, note: 1040, row: 1120, step: 110, footer: 1600 };

const num = (v) => Math.max(0, Math.round(Number(v) || 0));
/** A count the way a big number reads: 1,206 up to 999,999, then 1.24M. */
const count = (n) => (n < 1e6 ? commas(n) : short(n));

/** The numbers this story can show, each 0 when there is none. */
function numbers(d) {
  return {
    collisions: num(d.agentmash?.collisions),
    mentions: num(d.agentmash?.chatMentions),
    subagents: num(d.subagents?.total),
    hours: num(d.hours),
  };
}

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  const n = numbers(d);
  return n.collisions || n.mentions || n.subagents ? null : 'no collisions, chat mentions or subagents';
}

/**
 * Each agent's band in the heads-up: its dark end at the tile's edge, its own
 * colour in the middle, the light end against the agentmash mark. Claude
 * Code's and Codex's are the design's; the others take the colours the other
 * glow stories give them.
 */
const BAND = {
  'claude-code': ['#160a06', '#ff6a1f', '#ffd9a8'],
  codex: ['#0a0b26', '#4b55ff', '#c9ccff'],
  cursor: ['#0c0f15', '#7c8496', '#ffffff'],
  gemini: ['#04161b', '#19b8d8', '#b8f6ff'],
  antigravity: ['#0e0824', '#7a3bff', '#e2ccff'],
};

const pill = (content, size, { light = false, pad = [9, 18, 11], style = '', a = null, d = 0, t } = {}) => {
  const [attrs, vars] = motion(a, d, { t });
  return `<div${attrs} style="display: flex; align-items: flex-start; padding: ${pad[0]}px ${pad[1]}px ${pad[2]}px; border-radius: 999px; ${
    light ? 'background: #ffffff;' : 'background: rgba(5,5,6,0.85); border: 1.5px solid rgba(255,255,255,0.14);'
  } ${style} ${vars}">${text(content, size, { weight: 500, color: light ? C.ground : C.white })}</div>`;
};

/** The art layer of a tile: the tile's own box, hairline edge included. */
const layer = (inner, width, height) => `<div style="position: absolute; left: -1.5px; top: -1.5px; width: ${width}px; height: ${height}px;">${inner}</div>`;

/**
 * The heads-up: the person's two biggest agents meeting at the agentmash mark.
 * Each band reaches in from its edge of the tile as its logo slides in with
 * it, the mark pops in its light, the heads-up chip pops above it and the line
 * under it fades in. The mark breathes and the chip floats from then on.
 */
function headsUp(d, dy) {
  const [a, b = a] = d.agents;
  const band = (agent, side) => {
    const [dark, mid, light] = BAND[agent.id] ?? BAND.cursor;
    const left = side === 'left';
    const [attrs, vars] = motion(left ? 'grow-x' : 'grow-x-r', T.sides, { t: 980 });
    return `<div${attrs} style="position: absolute; top: ${146.09 + dy}px; left: ${left ? 0 : 630}px; width: 410px; height: 200px; border-radius: ${left ? '0 100px 100px 0' : '100px 0 0 100px'}; background: linear-gradient(${left ? 90 : 270}deg, ${dark} 0%, ${mid} 50%, ${light} 100%); ${vars}"></div>`;
  };
  const plate = (agent, x, a) => {
    const [attrs, vars] = motion(a, T.sides + 60, { t: 900 });
    return `<div${attrs} style="position: absolute; left: ${x}px; top: ${189.09 + dy}px; ${vars}">${logoTile(agent.logo, { tile: 114, radius: 32, size: 76 })}</div>`;
  };
  const [breathe, breatheVars] = motion('breathe', 2200, { t: 2800 });
  const [pop, popVars] = motion('pop', T.mark, { t: 780 });
  const mark = `<div${breathe} style="position: absolute; left: 428px; top: ${154.09 + dy}px; width: 184px; height: 184px; --s: 1.04; ${breatheVars}"><div${pop} style="width: 100%; height: 100%; border-radius: 46px; background: linear-gradient(180deg, #ffffff 0%, #dce6ff 100%); display: flex; align-items: center; justify-content: center; ${popVars}">${logo('agentmash', 'width: 114px; height: 114px', 'agentmash')}</div></div>`;
  const center = (inner, top) => `<div style="position: absolute; left: 520px; top: ${top + dy}px; transform: translateX(-50%);">${inner}</div>`;
  const [float, floatVars] = motion('float', 2000, { t: 2600 });
  const chip = `<div${float} style="--dy: -7px; ${floatVars}">${pill('heads-up', 30, { light: true, a: 'pop', d: T.chip, t: 700 })}</div>`;
  return layer(
    `${band(a, 'left')}${band(b, 'right')}${plate(a, 44, 'slide-l')}${plate(b, 882, 'slide-r')}${art('agentmash-light', `left: 300px; top: ${26.09 + dy}px; width: 440px; height: 440px`, '', { a: 'fade', d: T.mark - 80, t: 1200 })}${mark}${center(chip, 80.09)}${center(
      pill('before they touch the same file', 26, { pad: [8, 16, 10], a: 'fade', d: T.note, t: 700 }),
      362.09
    )}`,
    1040,
    ROW_H + 2 * dy
  );
}

/** The subagent kinds launched most, as pills: the first white, the next two dark. They pop in one after another from `at` ms, their counts counting. */
function kinds(d, height, at) {
  const top = (d.subagents?.types ?? []).filter((t) => num(t.count) > 0).slice(0, 3);
  const sizes = [64, 52, 44];
  const pads = [
    [18, 34, 22],
    [14, 28, 18],
    [12, 24, 15],
  ];
  const rows = top.map((t, i) => {
    const light = i === 0;
    const name = esc(String(t.type).replace(/^agentmash-crew:/, ''));
    const when = at + 140 + i * 130;
    const n = text(commas(t.count), sizes[i], { color: light ? 'rgba(5,5,6,0.55)' : 'rgba(255,255,255,0.55)', style: 'flex-shrink: 0;', count: true, d: when + 120, t: 600 });
    const [pt, px, pb] = pads[i];
    const [attrs, vars] = motion('pop', when, { t: 700 });
    return `<div${attrs} style="${vars} display: flex; align-items: baseline; gap: ${Math.round(sizes[i] * 0.4)}px; max-width: 900px; padding: ${pt}px ${px}px ${pb}px; border-radius: 999px; ${
      light ? 'background: #ffffff;' : 'background: rgba(5,5,6,0.85); border: 1.5px solid rgba(255,255,255,0.14);'
    }">${text(name, sizes[i], { weight: 500, color: light ? C.ground : C.white, fit: true, style: 'min-width: 0; overflow-x: clip;' })}${n}</div>`;
  });
  return `${text('most launched', 28, { color: LABEL, style: 'position: absolute; left: 32px; top: 32px;', a: 'fade', d: at, t: 600 })}<div style="position: absolute; left: 0; top: 0; width: 1037px; height: ${height - 3}px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; padding-top: 24px;">${rows.join('')}</div>`;
}

/** The chat mentions tile's bubbles, stretched with the tile; from `at` ms they slide in one by one, from alternate sides like a chat. */
function bubbles(width, { sx = width / 337.333, sy = 1, dy = 0, at = 0 } = {}) {
  const spots = [
    [32, 36, 180, 1],
    [100, 96, 190, 0.7],
    [32, 156, 140, 0.5],
    [80, 216, 210, 0.85],
  ];
  return spots
    .map(([x, y, bw, o], i) => {
      const [attrs, vars] = motion(i % 2 ? 'slide-r' : 'slide-l', at + i * 120, { t: 720 });
      return `<div${attrs} style="position: absolute; left: ${(32 + (x - 32) * sx).toFixed(2)}px; top: ${(y * sy + dy).toFixed(2)}px; width: ${(bw * sx).toFixed(2)}px; height: ${46 * sy}px; border-radius: ${23 * sy}px; opacity: ${o}; background: linear-gradient(90deg, #9fbeff 0%, #2e7bff 100%); ${vars}"></div>`;
    })
    .join('');
}

// The subagents tile's grid, the design's 7 by 7, row by row.
const GRID = [
  ['#2a1458', '#e2ccff', '#4a2a9a', '#4a2a9a', '#b79cff', '#7a3bff', '#4a2a9a'],
  ['#b79cff', '#b79cff', '#7a3bff', '#b79cff', '#b79cff', '#e2ccff', '#4a2a9a'],
  ['#4a2a9a', '#b79cff', '#b79cff', '#2a1458', '#b79cff', '#7a3bff', '#e2ccff'],
  ['#e2ccff', '#2a1458', '#7a3bff', '#e2ccff', '#b79cff', '#b79cff', '#7a3bff'],
  ['#e2ccff', '#e2ccff', '#4a2a9a', '#4a2a9a', '#e2ccff', '#4a2a9a', '#2a1458'],
  ['#4a2a9a', '#7a3bff', '#4a2a9a', '#e2ccff', '#7a3bff', '#b79cff', '#e2ccff'],
  ['#2a1458', '#4a2a9a', '#7a3bff', '#7a3bff', '#7a3bff', '#2a1458', '#e2ccff'],
];

/** The grid, centred; a wider tile repeats the design's columns across it. From `at` ms its cells pop in a wave from the top left corner. */
function grid(width, at = 0) {
  const cols = Math.max(7, Math.floor((width - 2 * 53.67 + 8) / 34));
  const x0 = (width - (cols * 34 - 8)) / 2;
  // the wave crosses the grid in about 400 ms whatever its width
  const step = Math.min(30, 400 / (cols + 5));
  const cells = [];
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < cols; c++) {
      const [attrs, vars] = motion('pop', Math.round(at + (r + c) * step), { t: 560 });
      cells.push(`<div${attrs} style="${vars} position: absolute; left: ${(x0 + c * 34).toFixed(2)}px; top: ${36 + r * 34}px; width: 26px; height: 26px; border-radius: 8px; background: ${GRID[r][(c + 3 * Math.floor(c / 7)) % 7]};"></div>`);
    }
  }
  return cells.join('');
}

/**
 * The hours tile's bars: a track as wide as the tile and, under it, a bar as
 * long as the hours of an average active day are of the day's 24.
 */
function hourBars(d, width, at = 0) {
  // a tile wider than two of the design's keeps the bars to its right half
  const wide = width > 600;
  const track = wide ? Math.round(width / 2 - 32) : width - 64;
  const x = wide ? width - 32 - track : 32;
  const perDay = d.activeDays > 0 ? d.hours / d.activeDays : 0;
  const bar = Math.max(48, Math.round(track * Math.min(1, perDay / 24)));
  // the track wipes in, then the bar grows along it
  const [wipe, wipeVars] = motion('wipe', at, { t: 760 });
  const [grow, growVars] = motion('grow-x', at + 200, { t: 1000 });
  return `<div${wipe} style="position: absolute; left: ${x}px; top: 74px; width: ${track}px; height: 48px; border-radius: 24px; background: rgba(255,255,255,0.14); ${wipeVars}"></div>
<div${grow} style="position: absolute; left: ${x}px; top: 182px; width: ${bar}px; height: 48px; border-radius: 24px; background: linear-gradient(90deg, #b8f6ff 0%, #19b8d8 100%); ${growVars}"></div>`;
}

const FILL = {
  mentions: 'linear-gradient(180deg, rgba(22,41,110,0.95) 0%, rgba(8,13,36,0.95) 100%)',
  subagents: 'linear-gradient(180deg, rgba(53,26,114,0.95) 0%, rgba(14,8,36,0.95) 100%)',
  hours: 'linear-gradient(180deg, rgba(10,79,92,0.95) 0%, rgba(4,22,27,0.95) 100%)',
};

/** What the story leads with and the row under it: the numbers above zero that are not already the big one. */
function plan(d) {
  const n = numbers(d);
  // the big number: collisions, else the subagents launched, else the chat mentions
  const lead =
    n.collisions > 0
      ? { key: 'collisions', top: 'with agentmash', value: n.collisions, line: `${noun(n.collisions, 'collision')} flagged before merge` }
      : n.subagents > 0
        ? { key: 'subagents', top: 'your agents launched', value: n.subagents, line: noun(n.subagents, 'subagent') }
        : { key: 'mentions', top: 'with agentmash', value: n.mentions, line: `${noun(n.mentions, 'mention')} of teammates’ agents in chat` };
  const row = [];
  if (n.mentions > 0 && lead.key !== 'mentions') row.push({ label: noun(n.mentions, 'chat mention'), value: n.mentions, fill: FILL.mentions, art: (bw, at) => bubbles(bw, { at }) });
  if (n.subagents > 0 && lead.key !== 'subagents') row.push({ label: noun(n.subagents, 'subagent'), value: n.subagents, fill: FILL.subagents, art: grid });
  if (n.hours > 0) row.push({ label: `${noun(n.hours, 'hour')} with agents`, value: n.hours, fill: FILL.hours, art: (bw, at) => hourBars(d, bw, at) });
  return { lead, row };
}

/** The hero's words: what the big number is, the number counting up, the line under it. */
const heroWords = (lead) => `${text(lead.top, 40, { color: DIM, a: 'fade', d: T.lead, t: 600 })}
${text(count(lead.value), 200, { weight: 500, fit: true, style: 'max-width: 100%; overflow-x: clip;', a: 'rise', d: T.number, t: 900, count: true })}
${text(lead.line, 40, { color: DIM, fit: true, style: 'max-width: 100%; overflow-x: clip;', a: 'fade', d: T.line, t: 700 })}`;

/** The middle tile's drawing in its 1040-wide box, `midH` tall: the heads-up, the most launched kinds, or chat bubbles. */
function middle(d, lead, midH) {
  const dy = (midH - ROW_H) / 2;
  const hasKinds = (d.subagents?.types ?? []).some((t) => num(t.count) > 0);
  return lead.key === 'collisions' && d.agents.length
    ? headsUp(d, dy)
    : hasKinds
      ? kinds(d, midH, T.sides)
      : layer(bubbles(1040, { sx: 2.4, sy: 1.6, dy: (midH - 262 * 1.6) / 2 - 20, at: T.sides }), 1040, midH);
}

/** A tile of the row: its art at the top, its label and number at the foot; it rises at `at`, its art playing and its number counting as it lands. */
function rowTile(t, at, { x, y, w, h }) {
  return tile(
    `${layer(t.art(w, at + 220), w, h)}
${text(t.label, 28, { color: LABEL, style: 'position: relative;' })}
${text(count(t.value), 76, { weight: 500, fit: true, style: 'position: relative; max-width: 100%; overflow-x: clip;', count: true, d: at + 160, t: 700 })}`,
    {
      a: 'rise',
      d: at,
      t: 800,
      x,
      y,
      w,
      h,
      fill: t.fill,
      style: 'display: flex; flex-direction: column; justify-content: flex-end; align-items: flex-start; gap: 8px; padding: 32px;',
    }
  );
}

const MID_FILL = 'linear-gradient(180deg, rgba(12,16,48,0.96) 0%, rgba(6,7,26,0.96) 100%)';

/**
 * The X frame (Figma 120:552): the hero over the heads-up on the left half,
 * the heads-up the story's drawing at 0.86 of its size; the row's tiles as
 * tall columns on the right, their art at the top and their numbers at the foot.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const { lead, row } = plan(d);
  const k = 352.4 / 410;
  // with no row the hero and the middle tile share the frame, side by side
  const alone = !row.length;
  const hero = tile(heroWords(lead), {
    a: 'rise',
    d: T.hero,
    t: 760,
    x: 40,
    y: 40,
    w: 913,
    h: alone ? 860 : 423,
    style: 'display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 8px; padding: 32px;',
  });
  const midBox = alone ? { x: 967, y: 40, w: 913, h: 860 } : { x: 40, y: 477, w: 913, h: 423 };
  const midH = midBox.h / k;
  const mid = tile(scaled(middle(d, lead, midH), { x: (midBox.w - 1040 * k) / 2 - 1.5, y: -1.5, w: 1040, h: midH, k }), { a: 'rise', d: T.mid, t: 820, ...midBox, fill: MID_FILL });
  const tw = row.length ? (913 - 14 * (row.length - 1)) / row.length : 0;
  const tiles = row.map((t, i) => rowTile(t, T.row + i * T.step, { x: 967 + i * (tw + 14), y: 40, w: tw, h: 860 })).join('');
  return storyX(key, `${hero}${mid}${tiles}${footerX({ d: T.footer })}`, {
    glows: [
      [56, 224, 600, 480, '#ff6a1f', 0.5, 150],
      [1264, 224, 600, 480, '#4b55ff', 0.52, 150],
      [790, 324, 340, 280, '#ffffff', 0.5, 90],
      [44, 523, 480, 460, '#2e7bff', 0.44, 160],
      [720, 634, 480, 380, '#7a3bff', 0.44, 160],
      [1413, 523, 480, 460, '#19c8ff', 0.38, 160],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const { lead, row } = plan(d);
  const hero = tile(heroWords(lead), { a: 'rise', d: T.hero, t: 760, y: 200, h: 365.636, style: 'display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 8px; padding: 32px;' });

  // with no row the middle tile runs down to where the row would end
  const midH = row.length ? ROW_H : ROW_Y + ROW_H - MID_Y;
  const mid = tile(middle(d, lead, midH), { a: 'rise', d: T.mid, t: 820, y: MID_Y, h: midH, fill: MID_FILL });

  const tw = row.length ? (1040 - 14 * (row.length - 1)) / row.length : 0;
  // the row's tiles rise one after another, each one's art playing and its number counting as it lands
  const tiles = row.map((t, i) => rowTile(t, T.row + i * T.step, { x: 20 + i * (tw + 14), y: ROW_Y, w: tw, h: ROW_H })).join('');

  return story(key, `${hero}${mid}${tiles}${footer({ d: T.footer })}`, {
    glow: { name: 'agentmash-glow', style: 'left: -250px; top: 0; width: 1580px; height: 1920px' },
  });
}
