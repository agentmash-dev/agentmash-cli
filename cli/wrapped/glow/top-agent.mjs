// 04 · number one agent (Figma 60:373): the agent with the most tokens on a
// big white tile under a glow in its own colours, its name, and three cells.
//
// Motion: the logo tile zooms in from a little large while its glow blooms
// behind it and the side tiles slide in to frame it; then the name tile
// rises, "your number one agent" and the name wipe in, the sessions line
// fades; the three cells rise one after another, their numbers counting up;
// the logo breathes from then on.

import { C, art, commas, durationLabel, esc, footer, footerX, logoBox, logo, motion, pct, plural, short, story, storyX, text, tile } from './kit.mjs';

export const key = 'top-agent';
export const w = 1080;
export const h = 1920;
export const label = 'number one agent';

/**
 * Each agent's colour family, shared by the top-agent, rivalry and network
 * stories. claude-code (warm) and codex (cool) are the design's own values;
 * the others follow the same recipe in the agent's colours.
 * tint: the logo tile's lower end (white at the top); panel: a rivalry
 * panel's top and bottom; edge: the network's link colour.
 */
export const FAMILY = {
  'claude-code': { tint: '#ffe3d2', panel: ['rgba(85,36,18,0.95)', 'rgba(22,10,6,0.95)'], edge: '#ff6a1f' },
  codex: { tint: '#dce6ff', panel: ['rgba(34,37,128,0.95)', 'rgba(10,11,38,0.95)'], edge: '#4b55ff' },
  cursor: { tint: '#e6e8ee', panel: ['rgba(58,61,72,0.95)', 'rgba(15,15,19,0.95)'], edge: '#aeb7cc' },
  gemini: { tint: '#d6f3ff', panel: ['rgba(10,74,110,0.95)', 'rgba(4,20,32,0.95)'], edge: '#19b8d8' },
  antigravity: { tint: '#e9ddff', panel: ['rgba(70,30,132,0.95)', 'rgba(19,8,40,0.95)'], edge: '#7a3bff' },
};

/** The agent's family, Cursor's grey for an id the table does not know. */
export const family = (id) => FAMILY[id] ?? FAMILY.cursor;

/** The agents with token counts, most first. */
export const counted = (d) => d.agents.filter((a) => (a.tokens ?? 0) > 0).sort((a, b) => b.tokens - a.tokens);

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  return counted(d).length ? null : 'no agent has token counts';
}

/** One of the three cells: a small label at the top, the value at the foot; it rises at `d` and its number counts up just after. */
function cell(x, name, value, d, { y = 1212.36, w = 337.333, h = 365.636 } = {}) {
  return tile(`${text(name, 28, { color: C.faint })}${text(value, 72, { weight: 500, fit: true, style: 'width: 100%; overflow-x: clip', count: true, d: d + 120, t: 600 })}`, {
    x,
    y,
    w,
    h,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; padding: 32px;',
    a: 'rise',
    d,
  });
}

/** The X frame's glow colours by agent: its own colour, and a lighter one at the logo's heart (Claude Code's are the design's). */
const GLOW_X = {
  'claude-code': ['#ff6a1f', '#ffc24a'],
  codex: ['#4b55ff', '#9fbeff'],
  cursor: ['#aeb7cc', '#ffffff'],
  gemini: ['#19b8d8', '#b8f6ff'],
  antigravity: ['#7a3bff', '#e2ccff'],
};

/**
 * The X frame (Figma 120:391): the logo on a tall white tile between the four
 * narrow tiles on the left half, the name and the three cells on the right.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const a = counted(d)[0];
  const fam = family(a.id);
  const side = [
    tile('', { x: 40, y: 40, w: 162, h: 423, a: 'slide-l', d: 140, t: 900 }),
    tile('', { x: 40, y: 477, w: 162, h: 423, a: 'slide-l', d: 230, t: 900 }),
    tile('', { x: 791, y: 40, w: 162, h: 423, a: 'slide-r', d: 180, t: 900 }),
    tile('', { x: 791, y: 477, w: 162, h: 423, a: 'slide-r', d: 270, t: 900 }),
  ].join('');
  // the design's Claude Code mark is 516 wide on the X frame; a square mark a little smaller, as on the story
  const [lw, lh] = logoBox(a.logo, a.logo === 'claude-code' ? 516 : 432);
  const [zoom, zoomVars] = motion('zoom', 0, { t: 1100 });
  const [breathe, breatheVars] = motion('breathe', 2000, { t: 2600 });
  const mark = logo(a.logo, `width: ${lw.toFixed(1)}px; height: ${lh.toFixed(1)}px; flex-shrink: 0; ${breatheVars} --s: 1.04;`, a.name).replace('<img ', `<img${breathe} `);
  const plate = `<div${zoom} style="position: absolute; left: 216px; top: 40px; width: 561px; height: 860px; border-radius: 44px; overflow: hidden; display: flex; align-items: center; justify-content: center; padding: 32px; background: linear-gradient(180deg, #ffffff 0%, ${fam.tint} 100%); ${zoomVars}">${mark}</div>`;
  const hero = tile(
    `${text('your number one agent', 40, { color: C.dim, a: 'wipe', d: 560, t: 700 })}${text(esc(a.name), 140, { weight: 500, fit: true, style: `width: 100%; overflow-x: clip;${drop(a.name, 14)}`, a: 'wipe', d: 660, t: 900 })}${text(
      `${plural(a.sessions, 'session')} and ${pct(a.share)} of every token`,
      40,
      { color: C.dim, fit: true, style: 'width: 100%; overflow-x: clip', a: 'fade', d: 980, t: 700 },
    )}`,
    { x: 967, y: 40, w: 913, h: 432, style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 12px; padding: 32px;', a: 'rise', d: 420, t: 800 },
  );
  const box = { y: 486, w: 295, h: 414 };
  const third = a.longestSessionMs > 0 ? cell(1585, 'longest session', duration(a.longestSessionMs), 1100, box) : cell(1585, 'sessions', commas(a.sessions), 1100, box);
  const cells = `${cell(967, 'tokens', short(a.tokens), 920, box)}${cell(1276, 'active days', commas(a.activeDays), 1010, box)}${third}`;
  const [own, light] = GLOW_X[a.id] ?? GLOW_X.cursor;
  return storyX(key, `${side}${plate}${hero}${cells}${footerX({ d: 1300 })}`, {
    glows: [
      [440, -163, 1040, 900, own, 0.82, 150],
      [740, 117, 440, 340, light, 0.82, 90],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const a = counted(d)[0];
  const fam = family(a.id);

  // the side tiles frame the logo tile, as in the design, sliding in from their own sides
  const side = [
    tile('', { x: 20, y: 200, w: 161.667, h: 239.091, a: 'slide-l', d: 140, t: 900 }),
    tile('', { x: 20, y: 453.09, w: 161.667, h: 365.636, a: 'slide-l', d: 230, t: 900 }),
    tile('', { x: 898.33, y: 200, w: 161.667, h: 365.636, a: 'slide-r', d: 180, t: 900 }),
    tile('', { x: 898.33, y: 579.64, w: 161.667, h: 239.091, a: 'slide-r', d: 270, t: 900 }),
  ].join('');

  // the design's Claude Code mark is 430 wide; a square mark sits a little
  // smaller so it carries about the same weight on the tile
  const [lw, lh] = logoBox(a.logo, a.logo === 'claude-code' ? 430 : 360);
  // the tile zooms in from a little large; the logo on it breathes once everything has landed
  const [zoom, zoomVars] = motion('zoom', 0, { t: 1100 });
  const [breathe, breatheVars] = motion('breathe', 2000, { t: 2600 });
  const mark = logo(a.logo, `width: ${lw.toFixed(1)}px; height: ${lh.toFixed(1)}px; flex-shrink: 0; ${breatheVars} --s: 1.04;`, a.name).replace('<img ', `<img${breathe} `);
  const plate = `<div${zoom} style="position: absolute; left: 195.67px; top: 200px; width: 688.667px; height: 618.727px; border-radius: 44px; overflow: hidden; display: flex; align-items: center; justify-content: center; padding: 32px; background: linear-gradient(180deg, #ffffff 0%, ${fam.tint} 100%); ${zoomVars}">${mark}</div>`;

  const hero = tile(
    `${text('your number one agent', 40, { color: C.dim, a: 'wipe', d: 560, t: 700 })}${text(esc(a.name), 140, { weight: 500, fit: true, style: `width: 100%; overflow-x: clip;${drop(a.name, 14)}`, a: 'wipe', d: 660, t: 900 })}${text(
      `${plural(a.sessions, 'session')} and ${pct(a.share)} of every token`,
      40,
      { color: C.dim, fit: true, style: 'width: 100%; overflow-x: clip', a: 'fade', d: 980, t: 700 },
    )}`,
    { y: 832.73, h: 365.636, style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 12px; padding: 32px;', a: 'rise', d: 420, t: 800 },
  );

  // a session span we did not measure swaps the cell for the session count
  const third = a.longestSessionMs > 0 ? cell(722.67, 'longest session', duration(a.longestSessionMs), 1100) : cell(722.67, 'sessions', commas(a.sessions), 1100);
  const cells = `${cell(20, 'tokens', short(a.tokens), 920)}${cell(371.33, 'active days', commas(a.activeDays), 1010)}${third}`;

  // the glow blooms out from behind the logo tile (a wrapper, so the glow keeps its own drift;
  // custom properties inherit, so the drift names its own length)
  const [bloom, bloomVars] = motion('pop', 0, { t: 1500, e: 'cubic-bezier(.16,1,.3,1)' });
  const glow = `<div${bloom} style="position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; transform-origin: 540px 509px; ${bloomVars}">${art(`top-agent-glow-${FAMILY[a.id] ? a.id : 'cursor'}`, 'left: -130px; top: -90.64px; width: 1340px; height: 2010.64px', '', { a: 'drift', t: 9000 })}</div>`;

  return story(key, `${glow}${side}${plate}${hero}${cells}${footer({ d: 1300 })}`);
}

/** Room under a line set solid (line-height 1) whose name hangs below the baseline, so it clears the line beneath. */
export function drop(name, px) {
  return /[gjpqy]/.test(name) ? ` margin-bottom: ${px}px;` : '';
}

/** '6h 12m' as the design writes it; under a minute rounds up to '1m'. */
function duration(ms) {
  return ms < 60000 ? '1m' : durationLabel(ms);
}
