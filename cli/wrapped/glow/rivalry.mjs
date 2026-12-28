// 05 · rivalry (Figma 61:220): the two agents with the most tokens on panels
// in their own colours, a "vs" pill between them, and how often the person
// went from one to the other.
//
// Motion: the title wipes in, the two panels slide in from opposite sides
// (the top agent from the left, the rival from the right) each with its half
// of the glow, their shares count up and their logo tiles pop; the vs pill
// pops between them last, then the switches line fades in.

import { C, art, commas, esc, footer, footerX, logoBox, logo, motion, noun, pct, plural, short, story, storyX, text, tile } from './kit.mjs';
import { FAMILY, counted, family } from './top-agent.mjs';

export const key = 'rivalry';
export const w = 1080;
export const h = 1920;
export const label = 'rivalry';

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  return counted(d).length < 2 ? 'fewer than two agents have token counts' : null;
}

/** The logo tile: 350 square, white to the agent's tint, the design's 265 (Claude Code) / 245 (square) marks; it pops at `d`. */
function plate(a, d) {
  const [lw, lh] = logoBox(a.logo, a.logo === 'claude-code' ? 265 : 245);
  const [pop, vars] = motion('pop', d, { t: 700, e: 'cubic-bezier(.34,1.32,.64,1)' });
  return `<div${pop} style="${vars} display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 350px; height: 350px; border-radius: 40px; background: linear-gradient(180deg, #ffffff 0%, ${family(a.id).tint} 100%);">${logo(a.logo, `width: ${lw.toFixed(1)}px; height: ${lh.toFixed(1)}px; flex-shrink: 0`, a.name)}</div>`;
}

/** The big share (counting up from `d`), the name and the small lines, aligned to the panel's outer edge. */
function words(a, align, d, width = 560) {
  const lines = [`${short(a.tokens)} ${noun(a.tokens, 'token')}`, plural(a.sessions, 'session')];
  if (a.monthsWon > 0) lines.push(`won ${plural(a.monthsWon, 'month')}`);
  const side = align === 'right' ? 'flex-end' : 'flex-start';
  // css counts the last letter's negative tracking into the line and the
  // design does not: right-aligned type steps in by it to end where the design's does
  const edge = (size) => (align === 'right' ? ` margin-right: ${(0.03 * size).toFixed(2)}px;` : '');
  return `<div style="display: flex; flex-direction: column; align-items: ${side}; gap: 10px; width: ${width}px; flex-shrink: 0; text-align: ${align};">
${text(pct(a.share), 180, { weight: 500, style: edge(180), count: true, d, t: 700 })}
${text(esc(a.name), 46, { weight: 500, fit: true, style: `max-width: 100%; overflow-x: clip;${edge(46)}` })}
<div style="font-size: 28px; line-height: 1.3; letter-spacing: -0.84px; color: rgba(255,255,255,0.7); white-space: nowrap;${edge(28)}">${lines.map((l) => `<p style="margin: 0">${l}</p>`).join('')}</div>
</div>`;
}

/** An agent's panel, sliding in at `d` from its logo's side: the first agent's logo sits left, the second's right. */
function panel(a, y, first, d, { x = 20, w = 1040, h = 492.182, wordsW = 560 } = {}) {
  const [top, bottom] = family(a.id).panel;
  const inner = first ? `${plate(a, d + 360)}${words(a, 'right', d + 200, wordsW)}` : `${words(a, 'left', d + 200, wordsW)}${plate(a, d + 360)}`;
  return tile(inner, {
    x,
    y,
    w,
    h,
    fill: `linear-gradient(180deg, ${top} 0%, ${bottom} 100%)`,
    style: 'display: flex; align-items: center; justify-content: space-between; padding: 32px;',
    a: first ? 'slide-l' : 'slide-r',
    d,
    t: 900,
  });
}

/** How often the person went from one of the two to the other, in words. */
function switchedLine(d, a, b) {
  const pair = d.switches.pairs.find((p) => (p.a === a.id && p.b === b.id) || (p.a === b.id && p.b === a.id));
  const n = pair?.count ?? 0;
  return n > 1 ? `you switched between them ${commas(n)} times` : n === 1 ? 'you switched between them once' : 'you never switched between them';
}

/**
 * The X frame (Figma 120:416): the title along the top, the two panels side by
 * side with a tall vs pill between them, the switches along the bottom.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const [a, b] = counted(d);
  const band = (inner, y, d0) =>
    tile(inner, { x: 40, y, w: 1840, h: 113, style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; padding: 28px;', a: 'fade', d: d0, t: 600 });
  const title = band(text('your biggest rivalry', 44, { weight: 500, a: 'wipe', d: 120, t: 700 }), 40, 0);
  const [pop, popVars] = motion('pop', 1180, { t: 650, e: 'cubic-bezier(.34,1.45,.64,1)' });
  const vs = `<div${pop} style="position: absolute; left: 880px; top: 167px; width: 160px; height: 606px; border-radius: 44px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: linear-gradient(180deg, #ffffff 0%, ${family(b.id).tint} 100%); ${popVars}">${text('vs', 60, { weight: 500, color: C.ground, a: 'breathe', d: 2000, t: 1300, style: '--s: 1.08' })}</div>`;
  const foot = band(text(switchedLine(d, a, b), 38, { weight: 500 }), 787, 1400);
  const box = { w: 826, h: 606, wordsW: 334 };
  const ea = family(a.id).edge;
  const eb = family(b.id).edge;
  return storyX(key, `${title}${panel(a, 167, true, 200, { x: 40, ...box })}${vs}${panel(b, 167, false, 380, { x: 1054, ...box })}${foot}${footerX({ d: 1500 })}`, {
    glows: [
      [67, -18, 720, 680, ea, 0.52, 150],
      [1133, 348, 720, 660, eb, 0.52, 150],
      [142, 400, 320, 200, ea, 0.52, 80],
      [1458, 400, 320, 200, eb, 0.52, 80],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const [a, b] = counted(d);
  const switched = switchedLine(d, a, b);

  const title = tile(text('your biggest rivalry', 44, { weight: 500, a: 'wipe', d: 120, t: 700 }), {
    y: 200,
    h: 112.545,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; padding: 28px;',
    a: 'fade',
    d: 0,
    t: 500,
  });
  // the pill pops last, with a small overshoot; its "vs" then beats slowly
  const [pop, popVars] = motion('pop', 1180, { t: 650, e: 'cubic-bezier(.34,1.45,.64,1)' });
  const vs = `<div${pop} style="position: absolute; left: 371.33px; top: 832.73px; width: 337.333px; height: 112.545px; border-radius: 44px; overflow: hidden; display: flex; align-items: center; justify-content: center; background: linear-gradient(180deg, #ffffff 0%, ${family(b.id).tint} 100%); ${popVars}">${text('vs', 60, { weight: 500, color: C.ground, a: 'breathe', d: 2000, t: 1300, style: '--s: 1.08' })}</div>`;
  const foot = tile(text(switched, 38, { weight: 500 }), {
    y: 1465.46,
    h: 112.545,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; padding: 28px;',
    a: 'fade',
    d: 1400,
    t: 700,
  });

  // each agent's half of the glow: the first's over its panel, the second's
  // the same art turned about the vs pill's centre so it sits over the other
  const glowName = (id) => `rivalry-glow-${FAMILY[id] ? id : 'cursor'}`;
  const glowBox = 'left: -270px; top: 0; width: 1620px; height: 1920px';
  // fading in with its panel; the turned half fades on a wrapper, since an entrance would replace its turn
  const [fadeB, fadeBVars] = motion('fade', 320, { t: 1300 });
  const glows = `${art(glowName(a.id), glowBox, '', { a: 'fade', d: 200, t: 1300 })}<div${fadeB} style="position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; ${fadeBVars}">${art(glowName(b.id), `${glowBox}; transform: rotate(180deg); transform-origin: 810px 888.727px`)}</div>`;

  return story(key, `${glows}${title}${panel(a, 326.55, true, 200)}${vs}${panel(b, 959.27, false, 380)}${foot}${footer({ d: 1500 })}`);
}

