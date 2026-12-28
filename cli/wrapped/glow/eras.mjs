// 07 · eras (Figma 61:294): the agent that led each run of months, a chip per
// era, a bar per month of the year as tall as its tokens over the busiest
// month's and coloured by that month's top agent, then the peak month and the
// months the year's most frequent leader spent on top.
//
// Motion: the title wipes in line by line; the bars grow up month by month
// like an equalizer, each era's chip popping as its first month grows and the
// letters fading in under them; then the two tiles rise, their numbers
// counting. The busiest bar shimmers from then on.

import { AGENT_NAMES, C, MONTHS, esc, footer, footerX, logoTile, motion, noun, parts, plural, short, story, storyX, text, tile } from './kit.mjs';

export const key = 'eras';
export const w = 1080;
export const h = 1920;
export const label = 'your year in eras';

const DIM = 'rgba(255,255,255,0.65)';
const AXIS = ['j', 'f', 'm', 'a', 'm', 'j', 'j', 'a', 's', 'o', 'n', 'd'];
const abbr = (m) => MONTHS[m].slice(0, 3).toLowerCase();

/**
 * A month bar's fill by its top agent: [top, bottom] of the plain bar and the
 * busiest month's brighter one. Claude Code's and Cursor's are the design's;
 * Codex, Gemini and Antigravity take the blue, cyan and violet the other glow
 * stories give them.
 */
const BAR = {
  'claude-code': { plain: ['#ffd9a8', '#ff6a1f'], peak: ['#ffffff', '#ffc24a', '#ff6a1f'] },
  cursor: { plain: ['#ffffff', '#7c8496'], peak: ['#ffffff', '#ffffff', '#9aa1b1'] },
  codex: { plain: ['#c9ccff', '#4b55ff'], peak: ['#ffffff', '#9aa2ff', '#4b55ff'] },
  gemini: { plain: ['#b8f6ff', '#19b8d8'], peak: ['#ffffff', '#7fe6f7', '#19b8d8'] },
  antigravity: { plain: ['#e2ccff', '#7a3bff'], peak: ['#ffffff', '#b79cff', '#7a3bff'] },
};

const BAR_W = 66;
const BAR_MAX = 500;
const GAP = 16;
// the chart tile's content box: 1040 less the hairline edges and 32px padding
const INNER = 1040 - 3 - 64;

// The entrance, in ms after the story opens: the title line by line, the
// chart, its bars month by month left to right (each era's chip popping as its
// first month grows), the letters under them, then the two tiles.
const T = { hero: 0, lead: 120, title: 200, line: 150, sub: 500, chart: 70, bars: 560, step: 60, tiles: 1280, footer: 1520 };
/** When month i's bar starts to grow. */
const barAt = (i) => T.bars + i * T.step;
// a wiped line is clipped to its box, so the box reaches past the glyphs
// above and below (descenders, quotes) without moving anything around it
const ROOM = 'padding: 0.14em 0 0.32em; margin: -0.14em 0 -0.32em;';

const nameOf = (d, id) => d.agents.find((a) => a.id === id)?.name ?? AGENT_NAMES[id] ?? id;

/** Months that have tokens, in order. */
const active = (d) => (d.months ?? []).filter((m) => m.tokens > 0);

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  return active(d).length < 2 ? 'fewer than two months with tokens' : null;
}

/** Calendar days of month m inside the period: 31 for a whole October, 5 for December up to the 5th. */
function daysIn(d, m) {
  const a = parts(d.period.start);
  const b = parts(d.period.end);
  const y = a.y === b.y || m >= a.m ? a.y : b.y;
  const first = a.y === y && a.m === m ? a.d : 1;
  const last = b.y === y && b.m === m ? b.d : new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Math.max(1, last - first + 1);
}

/**
 * The agent that topped the most months (ties to the one leading the last
 * era), with how many and its first and last month on top.
 */
function crown(d, months) {
  const won = new Map();
  for (const m of months) won.set(m.top, (won.get(m.top) ?? 0) + 1);
  const last = d.eras[d.eras.length - 1]?.agent;
  const [agent, count] = [...won.entries()].sort((x, y) => y[1] - x[1] || (y[0] === last) - (x[0] === last))[0];
  const mine = months.filter((m) => m.top === agent);
  return { agent, count, first: mine[0].month, last: mine[mine.length - 1].month };
}

/** The hero's three lines: lead, the two-line title, the line under it. */
function headline(d, months) {
  const name = (id) => esc(nameOf(d, id));
  const eras = d.eras.length ? d.eras : [{ agent: months[0].top, from: months[0].month, to: months[months.length - 1].month }];
  const last = eras[eras.length - 1];
  // the crown was never lost when every month from the era's start was the agent's own
  const kept = months.filter((m) => m.month >= last.from).every((m) => m.top === last.agent);
  if (eras.length < 2) {
    const won = months.filter((m) => m.top === last.agent).length;
    return {
      title: [`${d.period.short ? 'all along' : 'all year'} with`, name(last.agent)],
      sub: kept ? `${name(last.agent)} never lost the crown` : `${name(last.agent)} on top ${won} of ${plural(months.length, 'month')}`,
    };
  }
  const prev = eras[eras.length - 2];
  const toEnd = last.to === parts(d.period.end).m;
  return {
    title: [`the ${name(prev.agent)} era`, `ended in ${MONTHS[last.from]}`],
    sub: `and ${name(last.agent)} ${toEnd && kept ? 'never gave the crown back' : 'took over'}`,
  };
}

/** An era chip: the agent's logo on its plate, the era's name and its months; it pops out of its logo at `at` ms. `k` scales it. */
function chip(d, era, width, at, k = 1) {
  const range = era.from === era.to ? abbr(era.from) : `${abbr(era.from)} – ${abbr(era.to)}`;
  const words = `<div style="display: flex; flex-direction: column; gap: ${4 * k}px; align-items: flex-start; min-width: 0; width: ${(width - 68 * k).toFixed(2)}px;">
${text(`the ${esc(nameOf(d, era.agent))} era`, 28 * k, { weight: 500, fit: true, style: 'max-width: 100%; overflow-x: clip;' })}
${text(range, 24 * k, { color: 'rgba(255,255,255,0.6)' })}
</div>`;
  const [attrs, vars] = motion('pop', at, { t: 620 });
  return `<div${attrs} style="display: flex; align-items: center; gap: ${14 * k}px; height: ${60 * k}px; width: ${width.toFixed(2)}px; flex-shrink: 0; transform-origin: ${27 * k}px 50%; ${vars}">${logoTile(era.agent, { tile: 54 * k, radius: 15 * k, size: 36 * k })}${words}</div>`;
}

/**
 * The chips, three to a row at the design's 312px (the last of a row takes
 * what is left). Each pops just before its era's first month starts to grow,
 * never before the chip ahead of it. `k` scales them with the chart.
 */
function chips(d, k = 1) {
  const eras = d.eras;
  const at = [];
  for (const [i, e] of eras.entries()) at.push(Math.min(barAt(11), Math.max(i ? at[i - 1] + 90 : 0, barAt(e.from) - 60)));
  const perRow = eras.length <= 3 ? eras.length : Math.ceil(eras.length / 2);
  const rows = [];
  for (let i = 0; i < eras.length; i += perRow) rows.push(eras.slice(i, i + perRow));
  const inner = INNER * k;
  return `<div style="display: flex; flex-direction: column; gap: ${16 * k}px;">${rows
    .map((row, r) => `<div style="display: flex; gap: ${GAP * k}px; align-items: flex-start;">${row.map((e, i) => chip(d, e, i < row.length - 1 ? 312 * k : inner - (row.length - 1) * 328 * k, at[r * perRow + i], k)).join('')}</div>`)
    .join('')}</div>`;
}

/**
 * One bar per month of the year; an empty month is a faint stub. They grow
 * up left to right like an equalizer, the busiest month's a touch slower so
 * it lands last of its neighbours, and its letter fades in under each. The
 * busiest bar keeps shimmering.
 */
function bars(d, months, peak, k = 1) {
  const max = Math.max(...months.map((m) => m.tokens));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const bw = (BAR_W * k).toFixed(2);
  const r = (33 * k).toFixed(2);
  const cols = AXIS.map((_, i) => {
    const m = byMonth.get(i);
    if (!m) {
      const [attrs, vars] = motion('grow-y', barAt(i), { t: 520 });
      return `<div${attrs} style="width: ${bw}px; height: ${24 * k}px; border-radius: ${12 * k}px; background: rgba(255,255,255,0.07); flex-shrink: 0; ${vars}"></div>`;
    }
    const look = BAR[m.top] ?? BAR.cursor;
    const height = Math.max(BAR_W * k, Math.round((BAR_MAX * k * m.tokens) / max));
    if (i !== peak) {
      const [attrs, vars] = motion('grow-y', barAt(i), { t: 700 });
      return `<div${attrs} style="width: ${bw}px; height: ${height}px; border-radius: ${r}px; background: linear-gradient(180deg, ${look.plain[0]} 0%, ${look.plain[1]} 100%); flex-shrink: 0; ${vars}"></div>`;
    }
    const [attrs, vars] = motion('grow-y', barAt(i), { t: 940 });
    const [glow, glowVars] = motion('shimmer', barAt(11) + 900, { t: 1800 });
    return `<div${attrs} style="width: ${bw}px; height: ${height}px; flex-shrink: 0; ${vars}"><div${glow} style="width: 100%; height: 100%; border-radius: ${r}px; background: linear-gradient(180deg, ${look.peak[0]} 0%, ${look.peak[1]} 30%, ${look.peak[2]} 100%); --o: 0.8; ${glowVars}"></div></div>`;
  });
  const size = 28 * k;
  const labels = AXIS.map((l, i) => {
    const [attrs, vars] = motion('fade', barAt(i) + 260, { t: 520 });
    return `<p${attrs} style="margin: 0; width: ${bw}px; flex-shrink: 0; text-align: center; font-size: ${size.toFixed(2)}px; line-height: 1; font-weight: 500; letter-spacing: ${(-0.03 * size).toFixed(2)}px; color: ${i === peak ? C.white : 'rgba(255,255,255,0.5)'}; ${vars}">${l}</p>`;
  });
  return [
    `<div style="display: flex; gap: ${GAP * k}px; align-items: flex-end; height: ${BAR_MAX * k}px;">${cols.join('')}</div>`,
    `<div style="display: flex; gap: ${GAP * k}px; align-items: flex-start;">${labels.join('')}</div>`,
  ];
}

/** A stat tile of the bottom row: label, big value, the line under it. It rises at `at` ms, its numbers counting up as it lands. */
function stat(label, value, sub, { x, fill, at, y = 1338.91, w = 513, h = 239.091 }) {
  const count = { count: true, d: at + 160, t: 700 };
  const inner = `${text(label, 28, { color: 'rgba(255,255,255,0.75)' })}
<div style="display: flex; flex-direction: column; gap: 6px; align-items: flex-start; width: 100%; min-width: 0;">
${text(value, 76, { weight: 500, fit: true, style: 'max-width: 100%; overflow-x: clip;', ...count })}
${text(sub, 24, { color: DIM, fit: true, style: 'max-width: 100%; overflow-x: clip;', ...count })}
</div>`;
  return tile(inner, {
    a: 'rise',
    d: at,
    x,
    y,
    w,
    h,
    fill,
    style: 'display: flex; flex-direction: column; justify-content: space-between; align-items: flex-start; padding: 28px;',
  });
}

/** The months with tokens, the busiest of them, and the hero's lines. */
function facts(d) {
  const months = active(d);
  const busiest = d.busiestMonth != null && months.some((m) => m.month === d.busiestMonth) ? d.busiestMonth : months.reduce((a, b) => (b.tokens > a.tokens ? b : a)).month;
  return { months, busiest, ...headline(d, months) };
}

/** The hero's words: the lead, the two-line title wiping in line by line, the line under it. */
function heroWords({ title, sub }) {
  return `${text('your year in eras', 38, { color: DIM, a: 'fade', d: T.lead, t: 600 })}
<div style="display: flex; flex-direction: column; width: 100%; min-width: 0;">
${title.map((line, i) => text(line, 92, { weight: 500, fit: true, style: `max-width: 100%; overflow-x: clip; ${ROOM}`, a: 'wipe', d: T.title + i * T.line, t: 820 })).join('\n')}
</div>
${text(sub, 34, { color: DIM, fit: true, style: 'max-width: 100%; overflow-x: clip;', a: 'fade', d: T.sub, t: 700 })}`;
}

/** The two stat tiles: the peak month and the months the most frequent leader spent on top. */
function statTiles(d, { months, busiest }, places) {
  const peak = months.find((m) => m.month === busiest);
  const days = daysIn(d, busiest);
  const peakTile = stat('peak month', MONTHS[busiest], `${short(peak.tokens)} ${noun(peak.tokens, 'token')} in ${plural(days, 'day')}`, {
    ...places[0],
    fill: 'linear-gradient(180deg, rgba(85,36,18,0.95) 0%, rgba(22,10,6,0.95) 100%)',
    at: T.tiles,
  });
  const c = crown(d, months);
  const span = c.first === c.last ? abbr(c.first) : `${abbr(c.first)} to ${abbr(c.last)}`;
  const topTile = stat('months on top', `${c.count} of ${months.length}`, `${esc(nameOf(d, c.agent))}, ${span}`, {
    ...places[1],
    fill: 'linear-gradient(180deg, rgba(34,37,128,0.95) 0%, rgba(10,11,38,0.95) 100%)',
    at: T.tiles + 90,
  });
  return `${peakTile}${topTile}`;
}

/**
 * The X frame (Figma 120:490): the hero and the two stat tiles on the left
 * half, the chart on the right, its chips and bars at 913 of the story's 1040.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const f = facts(d);
  const hero = tile(heroWords(f), { a: 'rise', d: T.hero, t: 760, x: 40, y: 40, w: 913, h: 593, style: 'display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 12px; padding: 32px;' });
  const k = 913 / 1040;
  const [barsRow, labels] = bars(d, f.months, f.busiest, k);
  // the chips at the top, the letters at the foot, the bars in the middle of the room between
  const chart = tile(`${chips(d, k)}${barsRow}${labels}`, {
    a: 'rise',
    d: T.chart,
    t: 820,
    x: 967,
    y: 40,
    w: 913,
    h: 860,
    radius: 38.6,
    style: 'display: flex; flex-direction: column; justify-content: space-between; align-items: flex-start; padding: 28.1px;',
  });
  const tiles = statTiles(d, f, [
    { x: 40, y: 647, w: 449.5, h: 253 },
    { x: 503.5, y: 647, w: 449.5, h: 253 },
  ]);
  return storyX(key, `${hero}${chart}${tiles}${footerX({ d: T.footer })}`, {
    glows: [
      [870, 156, 820, 760, '#ff6a1f', 0.5, 150],
      [82, 256, 440, 560, '#aeb7cc', 0.3, 150],
      [24, -64, 520, 420, '#7a3bff', 0.41, 160],
      [1360, 634, 480, 380, '#2e7bff', 0.41, 160],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const f = facts(d);
  const hero = tile(heroWords(f), { a: 'rise', d: T.hero, t: 760, y: 200, h: 365.636, style: 'display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 12px; padding: 32px;' });

  const chart = tile(`${chips(d)}${bars(d, f.months, f.busiest).join('\n')}`, {
    a: 'rise',
    d: T.chart,
    t: 820,
    y: 579.64,
    h: 745.273,
    style: 'display: flex; flex-direction: column; justify-content: space-between; align-items: flex-start; padding: 32px;',
  });

  const tiles = statTiles(d, f, [{ x: 20 }, { x: 547 }]);

  return story(key, `${hero}${chart}${tiles}${footer({ d: T.footer })}`, {
    glow: { name: 'eras-glow', style: 'left: -260px; top: -110px; width: 1560px; height: 2030px' },
  });
}
