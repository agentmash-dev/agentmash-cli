// 01 · cover (Figma 60:226): the agentmash logo on a white tile between four
// bars tiles, and the title tile with its equaliser bars over the 2026
// WRAPPED lockup. All static art but the subtitle, which says how long the
// person's year was.

import { C, art, esc, logo, motion, story, storyX, text, tile } from './kit.mjs';

export const key = 'cover';
export const w = 1080;
export const h = 1920;
export const label = 'agentmash wrapped';

/** The cover is always shown. */
export function thin() {
  return null;
}

// The design's bar fill: white at the tile's edge fading through pink and
// violet to blue, then to nothing.
const DOWN = 'linear-gradient(180deg, rgb(255, 255, 255) 0%, rgb(255, 179, 230) 25%, rgb(154, 140, 255) 50%, rgb(46, 123, 255) 75%, rgba(46, 123, 255, 0) 100%)';
const UP = 'linear-gradient(180deg, rgba(46, 123, 255, 0) 0%, rgb(46, 123, 255) 25%, rgb(154, 140, 255) 50%, rgb(255, 179, 230) 75%, rgb(255, 255, 255) 100%)';

/** One bar; `a`/`d`/`t` grow it from the edge it hangs from or stands on. */
const bar = (x, y, bw, bh, fill, { a = null, d = 0, t } = {}) => {
  const [attrs, vars] = motion(a, d, { t });
  return `<div${attrs} style="position: absolute; left: ${x}px; top: ${y}px; width: ${bw}px; height: ${bh}px; background-image: ${fill};${vars ? ` ${vars}` : ''}"></div>`;
};

/**
 * A narrow side tile with two bars hanging from its top (down) or standing on
 * its bottom (up). It comes in from the edge its bars hang from (a top tile
 * drops, a bottom one rises) at `d`, and its bars grow out of that edge after it.
 */
function barsTile(x, y, th, bars, dir, d, { half = 80.833, left = 0, tw = 161.667 } = {}) {
  const inner = bars
    .map((bh, i) =>
      bar(left + i * half, dir === 'down' ? 0 : th - bh, half, bh, dir === 'down' ? DOWN : UP, {
        a: dir === 'down' ? 'grow-down' : 'grow-y',
        d: d + 180 + i * 90,
        t: 900,
      }),
    )
    .join('');
  return tile(`<div style="position: absolute; left: -1.5px; top: -1.5px; width: ${tw}px; height: ${th}px;">${inner}</div>`, {
    x,
    y,
    w: tw,
    h: th,
    a: dir === 'down' ? 'drop' : 'rise',
    d,
    t: 820,
  });
}

/**
 * The line under the lockup: the whole year when the person was with agents
 * before it began (or the data covers most of it), else since they started,
 * else since the first day on disk.
 * @param {import('../types').Period} p
 */
export function subtitle(p) {
  if (p.allYear || !p.short) return 'your year with agents';
  if (p.firstUse && p.firstUseLabel) return `with agents since ${esc(p.firstUseLabel)}`;
  return `your agents since ${esc(p.sinceLabel)}`;
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  // The opening, about 2.3 s: the white tile settles in from a little too big
  // while the four side tiles close in on it from above and below, their bars
  // growing out of their edges; the agentmash mark pops onto the white; the
  // title tile rises and its bars drop in one by one, left to right; then the
  // brand row, 2026 blurring into focus, WRAPPED wiping across, and the
  // subtitle last. After that the mark breathes.
  const sides = [
    barsTile(20, 200, 239.091, [167, 108], 'down', 80),
    barsTile(20, 453.09, 365.636, [146, 227], 'up', 160),
    barsTile(898.33, 200, 365.636, [183, 263], 'down', 140),
    barsTile(898.33, 579.64, 239.091, [158, 96], 'up', 220),
  ].join('');

  // the white tile: no hairline, a white to pale-blue fill, the logo at 300;
  // the mark pops in a box of its own size (the pop's transform), the image
  // inside it breathes (its own transform), so the two never fight
  const [tileA, tileV] = motion('zoom', 0, { t: 1000 });
  const [markA, markV] = motion('pop', 340, { t: 760 });
  const [airA, airV] = motion('breathe', 2400, { t: 2600 });
  const logoTile = `<div${tileA} style="position: absolute; left: 195.67px; top: 200px; width: 688.667px; height: 618.727px; border-radius: 44px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: linear-gradient(180deg, #ffffff 0%, #dce6ff 100%); ${tileV}"><div${markA} style="flex-shrink: 0; width: 300px; height: 300px; ${markV}"><div${airA} style="width: 300px; height: 300px; --s: 1.04; ${airV}">${logo('agentmash', 'width: 300px; height: 300px', 'agentmash')}</div></div></div>`;

  const title = titleTile(d, { y: 832.73, w: 1040, h: 887.273, barW: 130, left: 0, bars: [130, 200, 95, 165, 235, 120, 180, 105] });

  return story(key, `${sides}${logoTile}${title}`, {
    glow: { name: 'cover-glow', style: 'left: -300px; top: -190px; width: 1690px; height: 2110px' },
  });
}

/**
 * The title tile: its equaliser bars hanging from the top, the 2026 WRAPPED
 * lockup (60:262, placed as the design's grid places it) and the subtitle at
 * its foot. The bars drop in one by one, left to right, then the brand row,
 * 2026 blurring into focus, WRAPPED wiping across and the subtitle last.
 */
function titleTile(d, { x = 20, y, w, h, barW, left, bars }) {
  const titleBars = bars.map((bh, i) => bar(left + i * barW, 0, barW, bh, DOWN, { a: 'grow-down', d: 640 + i * 70, t: 820 })).join('');
  const [rowA, rowV] = motion('rise', 1020, { t: 700 });
  const lockup = `<div style="position: relative; flex-shrink: 0; width: 865px; height: 308.505px;">
<div${rowA} style="position: absolute; left: 275.89px; top: 0; height: 73.119px; display: flex; align-items: center; gap: 23.503px; ${rowV}">${logo('agentmash', 'width: 73.119px; height: 73.119px; flex-shrink: 0')}${text('agentmash', 41.782, { weight: 500 })}</div>
${art('cover-2026', 'left: 204.25px; top: 115.35px; width: 461.497px; height: 92.791px', '2026', { a: 'blur', d: 1140, t: 900 })}
${art('cover-wrapped', 'left: 0; top: 219.08px; width: 865px; height: 89.425px', 'wrapped', { a: 'wipe', d: 1300, t: 900 })}
</div>`;
  return tile(
    `<div style="position: absolute; left: -1.5px; top: -1.5px; width: ${w}px; height: ${h}px;">${titleBars}</div>${lockup}${text(subtitle(d.period), 44, { color: C.dim, style: 'position: relative; flex-shrink: 0', a: 'fade', d: 1700, t: 700 })}`,
    {
      x,
      y,
      w,
      h,
      style: 'display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 30px; padding: 32px;',
      a: 'rise',
      d: 420,
      t: 900,
    },
  );
}

/**
 * The X frame (Figma 120:244): the same pieces in a row, the four bars tiles
 * framing the white tile and the title tile, the mark bigger on a taller tile.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const wide = { half: 143, left: -62, tw: 162 };
  const narrow = { half: 93.5, left: -12.5, tw: 162 };
  const sides = [
    barsTile(40, 40, 423, [295.5, 191.1], 'down', 80, wide),
    barsTile(40, 477, 423, [168.9, 262.6], 'up', 160, narrow),
    barsTile(1718, 40, 423, [211.7, 304.3], 'down', 140, narrow),
    barsTile(1718, 477, 423, [279.5, 169.8], 'up', 220, wide),
  ].join('');
  const [tileA, tileV] = motion('zoom', 0, { t: 1000 });
  const [markA, markV] = motion('pop', 340, { t: 760 });
  const [airA, airV] = motion('breathe', 2400, { t: 2600 });
  const logoTile = `<div${tileA} style="position: absolute; left: 216px; top: 40px; width: 520px; height: 860px; border-radius: 44px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: linear-gradient(180deg, #ffffff 0%, #dce6ff 100%); ${tileV}"><div${markA} style="flex-shrink: 0; width: 390px; height: 390px; ${markV}"><div${airA} style="width: 390px; height: 390px; --s: 1.04; ${airV}">${logo('agentmash', 'width: 390px; height: 390px', 'agentmash')}</div></div></div>`;
  const title = titleTile(d, { x: 750, y: 40, w: 954, h: 860, barW: 126, left: -27, bars: [126, 193.9, 92.1, 159.9, 227.8, 116.3, 174.5, 101.8] });
  return storyX(key, `${sides}${logoTile}${title}`, {
    glows: [
      [460, -143, 1000, 860, '#2e7bff', 0.52, 150],
      [740, 117, 440, 340, '#ffffff', 0.52, 90],
      [-47, -117, 520, 460, '#7a3bff', 0.44, 160],
      [1447, 157, 520, 480, '#19c8ff', 0.38, 170],
      [1269, 462, 520, 440, '#c23bff', 0.28, 170],
      [44, 543, 480, 420, '#2e7bff', 0.33, 170],
    ],
  });
}
