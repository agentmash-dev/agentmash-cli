// 11 · share card (Figma 62:318), the card people post: who it is and the
// year, the top agent big with its share, the models as one bar by their share
// of all tokens, the agent personality, three numbers, every day of the year as
// a green grid (the best day lit), and a few facts as chips.
//
// The design's "top 2% of agentmash" chip, "commits 4,718" and "commits to
// github" grid have no data behind them: the chip says the year, the cell
// counts sessions and the grid is the person's own days with tokens.

import { MONTHS, art, commas, esc, footer, footerX, logo, logoBox, logoTile, motion, parts, pct, plural, short, story, storyX, text, tile, track } from './kit.mjs';
import { busiestHour, clipped, clockHour } from './peak.mjs';
import { isAvatar } from '../sources/avatar.mjs';

export const key = 'share';
export const w = 1080;
export const h = 1920;
export const label = 'your year, the card to share';

const BORDER = 'border: 1.5px solid rgba(255,255,255,0.08)';
const fill = (from, to) => `background: linear-gradient(180deg, ${from} 0%, ${to} 100%)`;

const PERSONALITY = { loyalist: 'the loyalist', 'night-owl': 'the night owl', marathoner: 'the marathoner', polyglot: 'the polyglot' };

// The grid's shades: no tokens, then the day's level 1 to 4; the best day white.
const EMPTY = '#1b1e24';
const GREENS = ['#0e4429', '#006d32', '#26a641', '#39d353'];
const CELL = 14;
// the grid's box: the card's content less the grid tile's edge and padding
const GRID_W = 1040 - 3 - 80 - 3 - 48;

// The top agent tile, shortened from the design's 470 to make room for the
// models bar under it, and its big logo's box: the design's Claude Code mark
// (400 x 251.583) at 0.8, centred between the pills and the name.
const TOP_H = 392;
const BIG = { cx: 477.5, cy: 186, w: 320, h: 201.27 };

// The models bar: a segment per model, most tokens first, in these colours; the
// models past the third are summed as one grey "other", so the legend holds at
// most four and a name like "Sonnet 4.5" fits whole.
const SEGMENTS = [
  ['#ffc24a', '#ff6a1f'],
  ['#9fbeff', '#2e7bff'],
  ['#d2c2ff', '#7a3bff'],
  ['#7fe3ff', '#0fa3c9'],
];
const OTHER = ['rgba(255,255,255,0.34)', 'rgba(255,255,255,0.2)'];
const NAMED = 3;

// Motion (glow.css), top to bottom: the card fades up, the header slides down,
// the top agent tile zooms in as its light blooms, the models bar grows a
// segment at a time left to right and its legend fades in after, the
// personality blurs in, the three cells rise counting, the year's grid fills in
// a wave a column at a time, the best day pops white, the chips pop, the
// footer last. The logo keeps breathing and its light shimmering.
const T = {
  header: 60,
  top: 160,
  light: 260,
  bar: 480, // the first segment
  barStep: 90,
  legend: 760,
  legendStep: 60,
  personality: 900,
  cells: 1040,
  cellStep: 80,
  grid: 1200,
  columns: 1240,
  columnStep: 9,
  best: 1760,
  chips: 1820,
  chipStep: 80,
  footer: 2040,
};
/** ' data-a="x"' and its timing vars, as one pair for a template. */
const m = (a, d, t, e) => motion(a, d, { t, e });
const SMOOTH = 'cubic-bezier(.16,1,.3,1)';
// Marks drawn dark (Cursor's) do not read on the tile's ground: they get the plate.
const ON_PLATE = new Set(['cursor', 'chatgpt']);

// The family word a model logo already says, left out of the model's name beside it.
const LOGO_WORD = { claude: 'Claude', chatgpt: 'GPT', gemini: 'Gemini' };

/** 1,206 up to 999,999, then 1.23M: a chip's number never runs past seven characters. */
const count = (n) => (n < 1e6 ? commas(n) : short(n));

/** Agents with tokens, most first. */
const counted = (d) => d.agents.filter((a) => (a.tokens ?? 0) > 0).sort((a, b) => b.tokens - a.tokens);

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  return counted(d).length ? null : 'no agent has token counts';
}

/**
 * 'Claude Fable 5.2' beside the Claude logo -> 'Fable 5.2'. 'GPT-5.5' stays,
 * and so does 'Gemini 3 Pro': the word goes only when a name follows it.
 */
export function modelName(m) {
  const word = LOGO_WORD[m.logo];
  const name = String(m.name ?? '');
  const rest = word && name.startsWith(`${word} `) ? name.slice(word.length + 1) : '';
  return /^\p{L}/u.test(rest) ? rest : name;
}

function pill(content, { size, color, bg, pad }) {
  return `<div style="display: flex; align-items: flex-start; flex-shrink: 0; padding: ${pad}; border-radius: 999px; background: ${bg};">${text(content, size, { weight: 500, color })}</div>`;
}

function header(d) {
  const user = d.meta?.user ? `@${esc(d.meta.user)}` : '@you';
  // the person's GitHub picture in the design's ring when the story has it, else the design's empty ring
  const photo = isAvatar(d.meta?.avatar)
    ? `<img src="${d.meta.avatar}" alt="" style="position: absolute; left: 0; top: 0; width: 68px; height: 68px; border-radius: 50%; object-fit: cover;" /><div style="position: absolute; inset: 0; border-radius: 50%; box-shadow: inset 0 0 0 2px rgba(255,255,255,0.35);"></div>`
    : art('share-avatar', 'left: 0; top: 0; width: 68px; height: 68px');
  const avatar = `<div style="position: relative; flex-shrink: 0; width: 68px; height: 68px;">${photo}</div>`;
  const [attrs, vars] = m('drop', T.header, 700);
  return `<div${attrs} style="display: flex; align-items: center; justify-content: space-between; gap: 24px; width: 100%; ${vars}">
<div style="display: flex; align-items: center; gap: 18px; min-width: 0;">${avatar}${text(user, 44, { weight: 500, fit: true, style: clipped('560px') })}</div>
${pill(`${esc(d.year)} wrapped`, { size: 28, color: '#ffffff', bg: '#2e3bff', pad: '8px 17px 11px' })}
</div>`;
}

/** The big logo in a box of its own size that breathes once the card is in; `big` is its box's centre and size. */
function bigLogo(id, big = BIG) {
  const [attrs, vars] = m('breathe', 1700, 3200);
  const box = (w, h, inner) => `<div${attrs} style="position: absolute; left: ${(big.cx - w / 2).toFixed(2)}px; top: ${(big.cy - h / 2).toFixed(2)}px; width: ${w.toFixed(2)}px; height: ${h.toFixed(2)}px; pointer-events: none; --s: 1.03; ${vars}">${inner}</div>`;
  if (ON_PLATE.has(id)) {
    const size = Math.round(big.h);
    return box(size, size, logoTile(id, { tile: size, radius: 60, size: Math.round(size * 2 / 3) }));
  }
  // the longer side fills the design's box: Claude Code's 400 wide, a square mark as tall as the box
  let [lw, lh] = logoBox(id, big.w);
  if (lh > big.h) [lw, lh] = [lw * (big.h / lh), big.h];
  return box(lw, lh, logo(id, `width: ${lw.toFixed(2)}px; height: ${lh.toFixed(2)}px`));
}

/**
 * "top n% worldwide" big across from the agent's name when that agent is Claude
 * Code and the story has the estimate (rank.mjs: its dollars a day against
 * Anthropic's published spread, Claude Code's alone), its ~ saying it is not a
 * count, "worldwide" smaller so the number leads.
 */
export function topPill(d, a) {
  const top = d.rank?.top;
  if (a.id !== 'claude-code' || typeof top !== 'number' || !(top >= 0.1 && top <= 50)) return '';
  const where = `<span style="margin-left: 12px; font-size: 30px; letter-spacing: ${track(30)};">worldwide</span>`;
  return pill(`top ~${top}%${where}`, { size: 52, color: '#050506', bg: 'linear-gradient(180deg, #ffd877 0%, #ffb627 100%)', pad: '9px 24px 13px' });
}

/**
 * The top agent tile: its pills, its logo big in its light, its name. `h` is
 * its height, `big` the logo's box, `light` the light's [width, height] about
 * the logo's centre, `nameMax` how wide the name may run beside "top ~n%".
 */
function topAgent(d, { h = TOP_H, big = BIG, light: [lw, lh] = [700, 540], nameMax = 560, nameWide = 890 } = {}) {
  const a = counted(d)[0];
  const pills = `<div style="position: relative; display: flex; align-items: center; justify-content: space-between; width: 100%;">
${pill('top agent', { size: 26, color: '#050506', bg: '#ffffff', pad: '8px 16px 10px' })}
${pill(`${pct(a.share)} of tokens`, { size: 26, color: '#ffffff', bg: 'rgba(5,5,6,0.55)', pad: '8px 16px 10px' })}
</div>`;
  const top = topPill(d, a);
  const name = `<div style="position: relative; display: flex; align-items: center; justify-content: space-between; gap: 24px; width: 100%;">
${text(esc(a.name), 68, { weight: 500, fit: true, style: clipped(top ? `${nameMax}px` : `${nameWide}px`) })}${top}
</div>`;
  const [attrs, vars] = m('zoom', T.top, 900);
  // the light blooms out of the logo, then shimmers (its own box carries the loop)
  const [shimmer, shimmerVars] = m('shimmer', T.light + 1300, 2800);
  const light = `<div${shimmer} style="position: absolute; left: ${(big.cx - lw / 2).toFixed(2)}px; top: ${(big.cy - lh / 2).toFixed(2)}px; width: ${lw}px; height: ${lh}px; --o: 0.7; ${shimmerVars}">${art('share-light', `left: 0; top: 0; width: ${lw}px; height: ${lh}px; --e: ${SMOOTH}`, '', { a: 'pop', d: T.light, t: 1200 })}</div>`;
  return `<div${attrs} style="position: relative; display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; flex-shrink: 0; width: 100%; height: ${h}px; padding: 30px 32px 28px; border-radius: 36px; overflow: hidden; ${BORDER}; ${fill('#5e2814', '#170a05')}; ${vars}">
${light}
${bigLogo(a.logo, big)}
${pills}
${name}
</div>`;
}

/**
 * The person's models by their share of all tokens, most first: up to three by
 * name, the rest as one "other" (a fourth model alone keeps its name).
 */
export function modelSlices(d) {
  const all = (d.models ?? []).filter((m) => (m.tokens ?? 0) > 0).sort((a, b) => b.tokens - a.tokens);
  const total = Number(d.total?.total) || all.reduce((s, m) => s + m.tokens, 0);
  const share = (tokens) => Math.min(1, tokens / total);
  const named = all.length > NAMED + 1 ? all.slice(0, NAMED) : all;
  const slices = named.map((m, i) => ({ name: modelName(m), logo: m.logo, tokens: m.tokens, share: share(m.tokens), colors: SEGMENTS[i] ?? OTHER, others: 0 }));
  const rest = all.slice(named.length);
  if (rest.length) {
    const tokens = rest.reduce((s, m) => s + m.tokens, 0);
    slices.push({ name: 'other', logo: null, tokens, share: share(tokens), colors: OTHER, others: rest.length });
  }
  return slices;
}

/** The models bar and its legend: each model's logo, short name and share; `room` keeps it apart from what follows. */
function models(d, room = 44) {
  const slices = modelSlices(d);
  if (!slices.length) return '';
  const sum = slices.reduce((s, m) => s + m.tokens, 0);
  // a segment at a time, left to right, each growing from its own left end
  const bar = slices
    .map((s, i) => {
      const [attrs, vars] = m('grow-x', T.bar + i * T.barStep, 620);
      return `<div${attrs} style="flex: ${((s.tokens / sum) * 1000).toFixed(3)} 1 0; min-width: 14px; height: 100%; border-radius: 12px; background: linear-gradient(180deg, ${s.colors[0]} 0%, ${s.colors[1]} 100%); ${vars}"></div>`;
    })
    .join('');
  const legendAt = Math.max(T.legend, T.bar + (slices.length - 1) * T.barStep + 200);
  const mark = (m) =>
    m.logo
      ? logoTile(m.logo, { tile: 52, radius: 15, size: 34 })
      : `<div style="display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 52px; height: 52px; border-radius: 15px; ${BORDER}; background: rgba(255,255,255,0.08);">${text(`+${m.others}`, 22, { weight: 500, color: 'rgba(255,255,255,0.8)' })}</div>`;
  const legend = slices
    .map((s, i) => [s, ...m('fade', legendAt + i * T.legendStep, 560)])
    .map(([m, attrs, vars]) => `<div${attrs} style="display: flex; align-items: center; gap: 12px; flex: 1 1 0; min-width: 0; ${vars}">
${mark(m)}
<div style="display: flex; flex-direction: column; align-items: flex-start; gap: 5px; min-width: 0; flex: 1 1 0;">
${text(pct(m.share), 30, { weight: 500 })}
<div style="display: flex; align-items: center; gap: 7px; width: 100%; min-width: 0;"><div style="flex-shrink: 0; width: 10px; height: 10px; border-radius: 5px; background: ${m.colors[1]};"></div>${text(esc(m.name), 22, { color: 'rgba(255,255,255,0.7)', style: `${clipped('100%')}; min-width: 0; text-overflow: ellipsis` })}</div>
</div>
</div>`)
    .join('');
  // the room under the legend keeps it apart from "your agent personality"
  return `<div style="display: flex; flex-direction: column; align-items: flex-start; gap: 18px; flex-shrink: 0; width: 100%; margin-bottom: ${room}px;">
<div style="display: flex; gap: 8px; width: 100%; height: 34px;">${bar}</div>
<div style="display: flex; align-items: center; gap: 16px; width: 100%;">${legend}</div>
</div>`;
}

function personality(d) {
  const name = PERSONALITY[d.personality?.type] ?? PERSONALITY.polyglot;
  return `<div style="display: flex; flex-direction: column; align-items: flex-start; gap: 8px; flex-shrink: 0;">
${text('your agent personality', 30, { color: 'rgba(255,255,255,0.65)', a: 'fade', d: T.personality, t: 600 })}
${text(name, 112, { weight: 500, a: 'blur', d: T.personality + 60, t: 900 })}
</div>`;
}

function cell(labelText, value, from, to, d, width = 309) {
  const [attrs, vars] = m('rise', d, 700);
  return `<div${attrs} style="display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; flex-shrink: 0; width: ${width}px; height: 176px; padding: 20px 24px 18px; border-radius: 32px; ${BORDER}; ${fill(from, to)}; ${vars}">
${text(labelText, 26, { color: 'rgba(255,255,255,0.75)' })}
${text(esc(value), 70, { weight: 500, fit: true, style: clipped('100%'), d: d + 100, count: true })}
</div>`;
}

function stats(d, width = 309) {
  const streak = Math.max(0, Number(d.streaks?.longest?.days) || 0);
  return `<div style="display: flex; align-items: flex-start; gap: 16px; width: 100%; flex-shrink: 0;">
${cell('tokens', short(d.total.total), 'rgba(22,41,110,0.95)', 'rgba(8,13,36,0.95)', T.cells, width)}
${cell('sessions', commas(d.sessions), 'rgba(13,68,40,0.95)', 'rgba(5,20,9,0.95)', T.cells + T.cellStep, width)}
${cell('streak', plural(streak, 'day'), 'rgba(53,26,114,0.95)', 'rgba(14,8,36,0.95)', T.cells + 2 * T.cellStep, width)}
</div>`;
}

/** Days since Jan 1 of the date's year (UTC, so no clock change shifts a day). */
const dayOfYear = (y, m, day) => Math.round((Date.UTC(y, m, day) - Date.UTC(y, 0, 1)) / 86400000);

/**
 * The year as a week-per-column grid, Sunday on top, each day shaded by its
 * level. `size` sets the grid's box, its cells and its type (the X frame's is
 * a little smaller, as the design draws it).
 */
function grid(d, { gridW = GRID_W, cell: CELL_PX = CELL, type = 26, pad = '20px 24px 22px', gapY = 14 } = {}) {
  const year = d.year;
  const lead = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const length = dayOfYear(year, 12, 1);
  const cols = Math.ceil((lead + length) / 7);
  const gap = Math.min(3.5, (gridW - cols * CELL_PX) / (cols - 1));
  const shade = new Array(length).fill(EMPTY);
  for (const day of d.daily ?? []) {
    const p = parts(day.date);
    if (p.y !== year || !(day.tokens > 0)) continue;
    shade[dayOfYear(p.y, p.m, p.d)] = GREENS[Math.min(4, Math.max(1, Number(day.level) || 1)) - 1];
  }
  const best = d.records?.biggestDay;
  let bestIndex = -1;
  if (best) {
    const p = parts(best.date);
    if (p.y === year) shade[(bestIndex = dayOfYear(p.y, p.m, p.d))] = '#ffffff';
  }
  let html = '';
  for (let c = 0; c < cols; c++) {
    let col = '';
    for (let r = 0; r < 7; r++) {
      const i = c * 7 + r - lead;
      const bg = i >= 0 && i < length ? shade[i] : 'transparent';
      // the best day pops in white once the wave has passed
      const [attrs, vars] = i === bestIndex ? m('pop', T.best, 700) : ['', ''];
      col += `<div${attrs} style="width: ${CELL_PX}px; height: ${CELL_PX}px; border-radius: ${(CELL_PX * 4 / 14).toFixed(2)}px; background: ${bg};${vars ? ` ${vars}` : ''}"></div>`;
    }
    // the wave: a column at a time, left to right
    const [attrs, vars] = m('pop', T.columns + c * T.columnStep, 460, SMOOTH);
    html += `<div${attrs} style="display: flex; flex-direction: column; gap: ${gap.toFixed(2)}px; ${vars}">${col}</div>`;
  }
  const bestLabel = best ? (() => {
    const p = parts(best.date);
    return text(`best day ${MONTHS[p.m].toLowerCase()} ${p.d}`, type, { weight: 500, a: 'fade', d: T.best, t: 600 });
  })() : '';
  const [attrs, vars] = m('fade', T.grid, 500);
  return `<div${attrs} style="display: flex; flex-direction: column; align-items: flex-start; gap: ${gapY}px; flex-shrink: 0; width: 100%; padding: ${pad}; border-radius: 32px; ${BORDER}; ${fill('#0b1a12', '#060b08')}; ${vars}">
<div style="display: flex; align-items: center; justify-content: space-between; width: 100%;">${text('every day of your year', type, { color: 'rgba(255,255,255,0.7)', a: 'fade', d: T.grid + 40, t: 500 })}${bestLabel}</div>
<div style="display: flex; align-items: flex-start; gap: ${gap.toFixed(2)}px;">${html}</div>
</div>`;
}

function chip(labelText, value, from, to, valueStyle = '') {
  return (d, [attrs, vars] = m('pop', d, 640)) => `<div${attrs} style="display: flex; align-items: center; gap: 12px; flex-shrink: 0; padding: 14px 22px 16px; border-radius: 999px; ${BORDER}; ${fill(from, to)}; ${vars}">
${text(labelText, 24, { color: 'rgba(255,255,255,0.75)' })}
${text(value, 26, { weight: 500, fit: !!valueStyle, style: valueStyle })}
</div>`;
}

function facts(d) {
  const chips = [];
  const hour = busiestHour(d);
  if (hour !== null) chips.push(chip('peak hour', clockHour(hour), 'rgba(34,37,128,0.95)', 'rgba(10,11,38,0.95)'));
  const word = d.words?.top?.word;
  if (word) chips.push(chip('most used word', `“${esc(word)}”`, 'rgba(88,21,81,0.95)', 'rgba(24,8,27,0.95)', clipped('240px')));
  const collisions = Math.max(0, Math.round(Number(d.agentmash?.collisions) || 0));
  const subagents = Math.max(0, Math.round(Number(d.subagents?.total) || 0));
  if (collisions > 0) chips.push(chip('collisions', count(collisions), 'rgba(10,79,92,0.95)', 'rgba(4,22,27,0.95)'));
  else if (subagents > 0) chips.push(chip('subagents', count(subagents), 'rgba(10,79,92,0.95)', 'rgba(4,22,27,0.95)'));
  return chips.length ? `<div style="display: flex; align-items: flex-start; gap: 12px; flex-shrink: 0;">${chips.map((c, i) => c(T.chips + i * T.chipStep)).join('')}</div>` : '';
}

const CARD_FILL = 'linear-gradient(180deg, rgba(22,22,30,0.95) 0%, rgba(8,8,12,0.97) 100%)';

/**
 * The X frame (Figma 119:245): the card across the frame, who it is and the
 * year along its top; the top agent and the models bar under it on the left,
 * the personality, the three numbers, the year's grid and the facts on the right.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const column = (x, inner) => `<div style="position: absolute; left: ${x}px; top: 140px; width: 860px; height: 680px; display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between;">${inner}</div>`;
  const hasModels = modelSlices(d).length > 0;
  // the top agent tile gives the models bar its room, or takes the column
  const top = topAgent(d, {
    h: hasModels ? 560 : 680,
    big: { cx: 430, cy: hasModels ? 268 : 330, w: 440, h: 276.8 },
    light: [800, 600],
    nameMax: 520,
    nameWide: 790,
  });
  const left = column(40, `${top}${models(d, 0)}`);
  const right = column(940, `${personality(d)}${stats(d, 276)}${grid(d, { gridW: 860 - 3 - 43.2, cell: 12.6, type: 23.4, pad: '18px 21.6px 19.8px', gapY: 12.6 })}${facts(d)}`);
  const card = tile(`<div style="position: absolute; left: 40px; top: 40px; width: 1760px;">${header(d)}</div>${left}${right}`, {
    x: 40,
    y: 40,
    w: 1840,
    h: 860,
    fill: CARD_FILL,
    a: 'fade',
    d: 0,
    t: 380,
  });
  return storyX(key, `${card}${footerX({ d: T.footer })}`, {
    glows: [
      [530, -300, 860, 620, '#ff6a1f', 0.41, 160],
      [-260, 260, 520, 560, '#2e7bff', 0.5, 160],
      [1660, 260, 520, 560, '#7a3bff', 0.5, 160],
      [530, 820, 860, 420, '#26a641', 0.33, 160],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const card = tile(`${header(d)}${topAgent(d)}${models(d)}${personality(d)}${stats(d)}${grid(d)}${facts(d)}`, {
    // 64 taller than the design's 1378, with the footer as much lower, for the models' room
    y: 200,
    h: 1442,
    fill: CARD_FILL,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; padding: 40px;',
    a: 'fade',
    d: 0,
    t: 380,
  });
  return story(key, `${card}${footer({ d: T.footer, y: 1656 })}`, {
    glow: { name: 'share-glow', style: 'left: -260px; top: 0; width: 1620px; height: 1920px' },
  });
}
