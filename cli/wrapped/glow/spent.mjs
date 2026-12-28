// 03 · where you spent the most (Figma 60:318): the agent with the most tokens
// on a big tile with its logo, then a row per other agent in its own colour,
// a glow from the left as wide as its share.

import { esc, footer, footerX, logoBox, logo, motion, pct, short, story, storyX, text, tile } from './kit.mjs';

export const key = 'spent';
export const w = 1080;
export const h = 1920;
export const label = 'where you spent the most';

/**
 * Each agent's colours: its tile's top-to-bottom fill, the share glow's colour
 * and the light end of its logo tile on the hero. Codex, Cursor, Gemini and
 * Antigravity's tile and glow are the design's rows, Claude Code's tile and
 * logo tile its hero; the rest (Claude Code's glow, the others' logo tile
 * tints) are drawn from the same colours.
 */
const LOOK = {
  'claude-code': { from: 'rgba(85,36,18,0.95)', to: 'rgba(22,10,6,0.95)', glow: '255,106,31', tint: '#ffe3d2' },
  codex: { from: 'rgba(34,37,128,0.95)', to: 'rgba(10,11,38,0.95)', glow: '75,85,255', tint: '#dfe1ff' },
  cursor: { from: 'rgba(40,48,64,0.95)', to: 'rgba(12,15,21,0.95)', glow: '139,147,166', tint: '#e6e9ef' },
  gemini: { from: 'rgba(10,79,92,0.95)', to: 'rgba(4,22,27,0.95)', glow: '25,184,216', tint: '#d4f5fb' },
  antigravity: { from: 'rgba(53,26,114,0.95)', to: 'rgba(14,8,36,0.95)', glow: '122,59,255', tint: '#e8dcff' },
};

const ROW_Y = [579.64, 832.73, 1085.82, 1338.91];
const ROW_H = 239.091;
// the design's glow is 491px wide for 18% of the tokens, 300 for 11%, 164 for 6%, 109 for 4%
const PX_PER_SHARE = 491 / 0.18;
const MIN_GLOW = 16;

/** @param {import('../types').WrappedData} d */
const counted = (d) => d.agents.filter((a) => (a.tokens ?? 0) > 0).sort((a, b) => b.tokens - a.tokens);

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  return counted(d).length ? null : 'no agent has token counts';
}

// border-box: the fill runs under the hairline edge from its own top, as in the
// design, instead of repeating its bottom colour there
const fillOf = (look) => `linear-gradient(180deg, ${look.from} 0%, ${look.to} 100%) border-box`;

/** A logo on the design's #f3f3f6 plate, or on a gradient plate (the hero's). */
function plate(id, tileSize, radius, size, bg) {
  const [lw, lh] = logoBox(id, size);
  return `<div style="display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: ${tileSize}px; height: ${tileSize}px; border-radius: ${radius}px; background: ${bg};">${logo(id, `width: ${lw.toFixed(1)}px; height: ${lh.toFixed(1)}px`)}</div>`;
}

// The motion, about 2.2 s: the hero tile rises, its label fades, the top
// agent's name wipes in left to right, its logo pops and its numbers count up
// (the logo breathes after); then the rows slide in from the left one after
// another, each one's glow growing across to its share while its share counts
// up and its tokens fade in. The footer comes last.
const ROW_AT = 560;
const ROW_STEP = 120;

/**
 * A number that counts up (count.mjs) inside a line of text, in a box held at
 * its final width: the shorter numbers on the way up sit at the box's right
 * end, so neither the words after it nor a right-aligned line jitter while it
 * counts. The count takes its delay and length from the --d and --t around it.
 * A bound ("<1%", ">99%") is not a count, so it stays as it is.
 */
const counting = (s) =>
  /^[<>]/.test(s)
    ? s
    : `<span style="display: inline-grid; justify-items: end;"><span style="grid-area: 1 / 1; visibility: hidden;">${s}</span><span data-count style="grid-area: 1 / 1;">${s}</span></span>`;

/**
 * An agent's row. `place` puts it (the story's full-width rows by default,
 * the X frame's half-width ones), `perShare` sets how far its glow reaches.
 * @param {import('../types').AgentStat} a
 */
function row(a, i, place = { y: ROW_Y[i], h: ROW_H }, perShare = PX_PER_SHARE) {
  const look = LOOK[a.id] ?? LOOK.cursor;
  const at = ROW_AT + i * ROW_STEP;
  const rowW = place.w ?? 1040;
  const rowH = place.h;
  const glowW = Math.min(rowW, Math.max(MIN_GLOW, Math.round(a.share * perShare)));
  const [glowA, glowV] = motion('grow-x', at + 180, { t: 1100 });
  const glow = `<div${glowA} style="position: absolute; left: -1.5px; top: -1.5px; width: ${glowW}px; height: ${rowH}px; background: linear-gradient(90deg, rgba(${look.glow},0.75) 0%, rgba(${look.glow},0) 100%); ${glowV}"></div>`;
  const agent = `<div style="position: relative; display: flex; align-items: center; gap: 28px; min-width: 0;">${plate(a.logo, 126, 35, 84, '#f3f3f6')}${text(esc(a.name), 60, { weight: 500, fit: true, style: `max-width: ${place.nameMax ?? 520}px` })}</div>`;
  // the padding gives back the tracking CSS adds after a run's last letter, so
  // the right-aligned numbers end where the design's do
  const value = `<div style="position: relative; display: flex; align-items: center; gap: 28px; flex-shrink: 0;">${text(short(a.tokens), 40, { color: 'rgba(255,255,255,0.7)', style: 'padding-right: 1.2px', a: 'fade', d: at + 380, t: 600 })}${text(counting(pct(a.share)), 96, { weight: 500, style: 'padding-right: 2.88px', a: 'fade', d: at + 200, t: 600 })}</div>`;
  return tile(`${glow}${agent}${value}`, {
    x: place.x ?? 20,
    y: place.y,
    w: rowW,
    h: rowH,
    fill: fillOf(look),
    style: 'display: flex; align-items: center; justify-content: space-between; gap: 32px; padding: 32px;',
    a: 'slide-l',
    d: at,
    t: 860,
  });
}

/** The hero: where the most tokens went, the agent's name big, its share, and its logo on a plate. */
function heroTile(top, place) {
  const look = LOOK[top.id] ?? LOOK.cursor;
  const dim = 'rgba(255,255,255,0.7)';
  // the name wipes in a box a little bigger than its line, so the wipe's last
  // frame (a clip to that box) never cuts a descender or an overhang
  const [wipeA, wipeV] = motion('wipe', 220, { t: 900 });
  const words = `<div style="display: flex; flex-direction: column; align-items: flex-start; gap: 12px; min-width: 0;">
${text('where you spent the most', 40, { color: dim, a: 'fade', d: 120, t: 600 })}
<div${wipeA} style="padding: 32px 24px 48px 16px; margin: -32px -24px -48px -16px; max-width: calc(100% + 40px); ${wipeV}">${text(esc(top.name), 124, { weight: 500, fit: true, style: `max-width: ${place.nameMax ?? 700}px` })}</div>
${text(`${counting(pct(top.share))} of your tokens, ${counting(short(top.tokens))} of them`, 40, { color: dim, a: 'fade', d: 460, t: 640 })}
</div>`;
  // the plate pops in a box of its own size, and breathes inside it once it has landed
  const [popA, popV] = motion('pop', 400, { t: 760 });
  const [airA, airV] = motion('breathe', 2200, { t: 2800 });
  return tile(
    `${words}<div${popA} style="flex-shrink: 0; ${popV}"><div${airA} style="--s: 1.035; ${airV}">${plate(top.logo, 210, 40, 150, `linear-gradient(180deg, #ffffff 0%, ${look.tint} 100%)`)}</div></div>`,
    {
      ...place,
      fill: fillOf(look),
      style: 'display: flex; align-items: center; justify-content: space-between; gap: 32px; padding: 32px;',
      a: 'rise',
      d: 0,
      t: 760,
    },
  );
}

/**
 * The X frame (Figma 120:336): the hero across the top, the other agents two
 * to a row under it.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const [top, ...rest] = counted(d);
  const hero = heroTile(top, { x: 40, y: 40, w: 1840, h: 300, nameMax: 1400 });
  const rows = rest.slice(0, 4);
  // two to a row; one left over takes the whole row
  const places = rows.map((_, i) => {
    const alone = rows.length % 2 === 1 && i === rows.length - 1;
    return { x: alone || i % 2 === 0 ? 40 : 967, y: i < 2 ? 354 : 634, w: alone ? 1840 : 913, h: 266, nameMax: alone ? 1200 : 360 };
  });
  // the design's glow is 546px wide for 18% of the tokens, on a 913px row
  const tiles = rows.map((a, i) => row(a, i, places[i], 546.3 / 0.18)).join('');
  return storyX(key, `${hero}${tiles}${footerX({ d: ROW_AT + rows.length * ROW_STEP + 360 })}`, {
    glows: [
      [1229, -25, 600, 480, '#ff6a1f', 0.5, 150],
      [34, 157, 500, 480, '#4b55ff', 0.44, 160],
      [1406, 310, 460, 460, '#19c8ff', 0.33, 160],
      [106, 513, 500, 480, '#7a3bff', 0.41, 160],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const [top, ...rest] = counted(d);
  const hero = heroTile(top, { y: 200, h: 365.636 });
  const rows = rest.slice(0, 4);

  return story(key, `${hero}${rows.map((a, i) => row(a, i)).join('')}${footer({ d: ROW_AT + rows.length * ROW_STEP + 360 })}`, {
    glow: { name: 'spent-glow', style: 'left: -250px; top: -7.18px; width: 1560px; height: 1927.18px' },
  });
}
