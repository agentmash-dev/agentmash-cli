// 10 · peak hour (Figma 62:264): a line by the hour the person's agents used
// the most tokens, a 24-hour dial whose rays grow with each hour's tokens (the
// peak ray in the warm gradient, the light behind it), then the sessions that
// began after midnight and the weekday with the most tokens.

import { WEEKDAYS, commas, esc, footer, footerX, art, motion, scaled, story, storyX, text, tile } from './kit.mjs';

export const key = 'peak';
export const w = 1080;
export const h = 1920;
export const label = 'your peak hour';

const DIM = 'rgba(255,255,255,0.65)';
const LABEL = 'rgba(255,255,255,0.75)';

// The dial, in the design's art coordinates (the tile's box less its 1.5px
// edge): rays start 170px from the centre, 20px thick; the quietest hour's ray
// is 73.75px long and the peak's 180, as the design draws its hours 7 and 3.
const CX = 520;
const CY = 435.91;
const R0 = 170;
const RAY_MIN = 73.75;
const RAY_MAX = 180;
const BLUE = ['#2e3b9a', '#9fbeff'];
const WARM = ['#ffc24a', '#ff3d8b'];
const LIGHT = 460;

// Motion (glow.css): the line wipes in, then the rays spin out round the dial
// from 12 am in hour order, each growing outward from the centre; the peak ray
// waits and lights last with its glow, the hour in the centre zooms in, the
// clock words fade in, the two tiles rise (the night sessions counting) and
// the footer last. The peak's light keeps breathing.
const SWEEP = 340; // the first ray
const STEP = 28; // between two rays
const PEAK = SWEEP + 23 * STEP + 60; // the peak ray, after the sweep
const ROW = PEAK + 340; // the bottom tiles

/**
 * A fitted text's box: as wide as `max` at most, cut past it, with room above
 * and below the line for accents and descenders (the line is 1em tall).
 */
export const clipped = (max) => `max-width: ${max}; overflow: hidden; padding: 0.1em 0 0.25em; margin: -0.1em 0 -0.25em`;

/** Tokens by hour, 24 numbers, never negative. */
const hours = (d) => Array.from({ length: 24 }, (_, i) => Math.max(0, Number(d.hourly?.tokens?.[i]) || 0));

/** The busiest hour: the data's peak when it has tokens, else the hour with the most; null when no hour has any. */
export function busiestHour(d, tokens = hours(d)) {
  const max = Math.max(...tokens);
  if (!(max > 0)) return null;
  const p = d.hourly?.peak;
  if (Number.isInteger(p) && p >= 0 && p < 24 && tokens[p] > 0) return p;
  return tokens.indexOf(max);
}

/** 0 -> '12 am', 3 -> '3 am', 15 -> '3 pm': the dial's own tick words. */
export function clockHour(hr) {
  const v = ((Math.round(Number(hr) || 0) % 24) + 24) % 24;
  return `${v % 12 === 0 ? 12 : v % 12} ${v < 12 ? 'am' : 'pm'}`;
}

/** The headline for the part of the day the peak falls in, in the lines it breaks into. */
function headline(hr) {
  if (hr < 6) return ['your agents never sleep,', 'you should'];
  if (hr < 12) return ['your agents are morning people'];
  if (hr < 18) return ['your agents peak after lunch'];
  return ['your agents come alive', 'in the evening'];
}

/** The weekday with the most tokens and what it says. null when no weekday has any. */
function peakDay(d) {
  const days = Array.from({ length: 7 }, (_, i) => Math.max(0, Number(d.weekdays?.[i]) || 0));
  const max = Math.max(...days);
  if (!(max > 0)) return null;
  const i = days.indexOf(max);
  const line = i >= 2 && i <= 4 ? 'you ship most midweek' : i === 1 ? 'you start the week strong' : i === 5 ? 'you ship before the weekend' : 'you ship on weekends';
  return { name: WEEKDAYS[i], line };
}

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  return busiestHour(d) === null ? 'no hour has tokens' : null;
}

/** A ray turned to its hour; the bar inside it grows outward from its inner end at `d`. */
function ray(hr, length, colors, d, t) {
  const angle = hr * 15 - 90;
  const [attrs, vars] = motion('grow-x', d, { t });
  return `<div style="position: absolute; left: ${CX}px; top: ${(CY - 10).toFixed(2)}px; width: ${length.toFixed(2)}px; height: 20px; transform-origin: 0 50%; transform: rotate(${angle}deg) translateX(${R0}px);"><div${attrs} style="width: 100%; height: 100%; border-radius: 10px; background: linear-gradient(90deg, ${colors[0]} 0%, ${colors[1]} 100%); ${vars}"></div></div>`;
}

const DIAL_FILL = 'linear-gradient(180deg, rgba(14,16,48,0.96) 0%, rgba(6,7,26,0.96) 100%)';

function dial(tokens, peak) {
  const inner = `<div style="position: absolute; left: -1.5px; top: -1.5px; width: 1040px; height: 871.818px;">${dialArt(tokens, peak)}</div>`;
  return tile(inner, { y: 453.09, h: 871.818, fill: DIAL_FILL, a: 'fade', d: 150, t: 600 });
}

/** The dial in its tile's own 1040 x 871.818 box: the peak's light, the rays, the hour in the centre and the clock words. */
function dialArt(tokens, peak) {
  const max = tokens[peak];
  // the light sits on the peak ray's middle, as it does on the design's 3 am
  const rad = (peak * 15 * Math.PI) / 180;
  const mid = R0 + RAY_MAX / 2;
  const lx = CX + mid * Math.sin(rad) - LIGHT / 2;
  const ly = CY - mid * Math.cos(rad) - LIGHT / 2;
  // the light blooms with the peak ray, then breathes (its own box carries the loop)
  const [breathe, breatheVars] = motion('breathe', PEAK + 1100, { t: 2600 });
  const light = `<div${breathe} style="position: absolute; left: ${lx.toFixed(2)}px; top: ${ly.toFixed(2)}px; width: ${LIGHT}px; height: ${LIGHT}px; --s: 1.08; ${breatheVars}">${art('peak-light', `left: 0; top: 0; width: ${LIGHT}px; height: ${LIGHT}px; --e: cubic-bezier(.16,1,.3,1)`, '', { a: 'pop', d: PEAK, t: 1100 })}</div>`;
  // the sweep skips the peak's turn; the peak ray grows last, slower
  let k = 0;
  const rays = tokens
    .map((t, hr) => {
      const length = RAY_MIN + (RAY_MAX - RAY_MIN) * (max ? t / max : 0);
      return hr === peak ? ray(hr, length, WARM, PEAK, 760) : ray(hr, length, BLUE, SWEEP + STEP * k++, 560);
    })
    .join('');
  const tick = (word, left, top, d) => text(word, 26, { weight: 500, color: 'rgba(255,255,255,0.6)', style: `position: absolute; left: ${left}px; top: ${top}px;`, a: 'fade', d, t: 600 });
  // the hour's descenders ("pm") reach below its line box: the label sits clear of them
  const centre = `<div style="position: absolute; left: ${CX - 165}px; top: 341.91px; width: 330px; display: flex; flex-direction: column; align-items: center; gap: 30px;">
${text(clockHour(peak), 130, { weight: 500, fit: true, style: `${clipped('300px')}; text-align: center`, a: 'zoom', d: PEAK + 60, t: 900 })}
${text('busiest hour', 28, { color: DIM, a: 'fade', d: PEAK + 200, t: 600 })}
</div>`;
  const ticks = [tick('12 am', 487.5, 34.91, PEAK + 160), tick('6 am', 901.5, 422.91, PEAK + 220), tick('12 pm', 487, 810.91, PEAK + 280), tick('6 pm', 81, 422.91, PEAK + 340)].join('');
  return `${light}${rays}${centre}${ticks}`;
}

/** A stat tile of the bottom row: a label on top, the value (and its line) at the bottom. */
function stat(labelText, value, line, x, width, fill, d, count, { y = 1338.91, h = 239.091 } = {}) {
  const valueBlock = `<div style="display: flex; flex-direction: column; align-items: flex-start; gap: 6px; width: 100%;">
${text(esc(value), 76, { weight: 500, fit: true, style: clipped('100%'), d: d + 120, count })}
${line ? text(esc(line), 24, { color: DIM }) : ''}
</div>`;
  return tile(`${text(esc(labelText), 28, { color: LABEL })}${valueBlock}`, {
    x,
    y,
    w: width,
    h,
    fill,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; padding: 28px;',
    a: 'rise',
    d,
  });
}

/** The hero's words: "your peak hour" and the line for the part of the day it falls in. */
const heroWords = (peak) =>
  `${text('your peak hour', 38, { color: DIM, a: 'fade', d: 60, t: 600 })}<div>${headline(peak).map((l, i) => text(esc(l), 64, { weight: 500, a: 'wipe', d: 140 + i * 110, t: 760 })).join('')}</div>`;

/** The bottom row's cells: the sessions begun after midnight and the peak weekday, each when there is one. */
function cellsOf(d) {
  const night = Math.max(0, Math.round(Number(d.nightSessions) || 0));
  const day = peakDay(d);
  return [
    night > 0 ? { label: 'sessions after midnight', value: commas(night), line: null, count: true, fill: 'linear-gradient(180deg, rgba(53,26,114,0.95) 0%, rgba(14,8,36,0.95) 100%)' } : null,
    day ? { label: 'peak day', value: day.name, line: day.line, count: false, fill: 'linear-gradient(180deg, rgba(10,79,92,0.95) 0%, rgba(4,22,27,0.95) 100%)' } : null,
  ].filter(Boolean);
}

/**
 * The X frame (Figma 120:694): the line and the two cells on the left half,
 * the dial on the right, the story's dial at 913 of its 1040.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const tokens = hours(d);
  const peak = /** @type {number} */ (busiestHour(d, tokens));
  const cells = cellsOf(d);
  // with no cells the line takes the whole left half
  const hero = tile(heroWords(peak), {
    x: 40,
    y: 40,
    w: 913,
    h: cells.length ? 593 : 860,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 12px; padding: 28px;',
    a: 'fade',
    d: 0,
    t: 500,
  });
  const k = 913 / 1040;
  const dialTile = tile(scaled(dialArt(tokens, peak), { x: -1.5, y: 45.8, w: 1040, h: 871.818, k }), { x: 967, y: 40, w: 913, h: 860, fill: DIAL_FILL, a: 'fade', d: 150, t: 600 });
  const cellW = cells.length === 2 ? 449.5 : 913;
  const row = cells.map((c, i) => stat(c.label, c.value, c.line, 40 + i * (cellW + 14), cellW, c.fill, ROW + i * 110, c.count, { y: 647, h: 253 })).join('');
  return storyX(key, `${hero}${dialTile}${row}${footerX({ d: ROW + 260 })}`, {
    glows: [
      [530, 100, 860, 800, '#4b55ff', 0.47, 160],
      [1126, 205, 380, 380, '#ff3d8b', 0.38, 130],
      [24, -64, 520, 420, '#7a3bff', 0.44, 160],
      [116, 644, 480, 360, '#19c8ff', 0.3, 160],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const tokens = hours(d);
  const peak = /** @type {number} */ (busiestHour(d, tokens));

  const hero = tile(heroWords(peak), { y: 200, h: 239.091, style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 12px; padding: 28px;', a: 'fade', d: 0, t: 500 });

  const cells = cellsOf(d);
  // two tiles share the row as the design's 513 + 14 + 513; one alone takes it all
  const cellW = cells.length === 2 ? 513 : 1040;
  const row = cells.map((c, i) => stat(c.label, c.value, c.line, 20 + i * (cellW + 14), cellW, c.fill, ROW + i * 110, c.count)).join('');

  return story(key, `${hero}${dial(tokens, peak)}${row}${footer({ d: ROW + 260 })}`, {
    glow: { name: 'peak-glow', style: 'left: -260px; top: -110px; width: 1390px; height: 2030px' },
  });
}
