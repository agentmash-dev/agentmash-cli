// 12 · see you in 2027 (Figma 63:220): the closing frame, the same for
// everyone. The blue arcs rise from the bottom, the agentmash mark and name
// over the SEE YOU IN 2027 lockup, the line under it, the footer.
//
// Motion (glow.css): the arcs open out from the bottom one after another, the
// smallest first, the lockup zooms in, the brand row and the line fade in, the
// footer rises; then the arcs keep breathing.

import { art, footer, footerX, logo, motion, story, storyX, text } from './kit.mjs';

export const key = 'outro';
export const w = 1080;
export const h = 1920;
export const label = 'see you in 2027';

// outro-arcs.svg: ten discs on one centre, each 104px smaller than the one
// under it, the art placed at its own size (2280 x 3130) at left -600.
const ART = { x: -600, w: 2280, h: 3130 };
const CX = 1140;
const CY = 1990;
const RADII = Array.from({ length: 10 }, (_, i) => 1140 - 104 * i);
// each arc's copy reaches this far past its own disc, so the copies overlap
// and every pixel of the still frame is one copy's own, never two edges blended
const OVERLAP = 6;
const ARC = { first: 0, step: 75, t: 900 };
const LAST_ARC = ARC.first + (RADII.length - 1) * ARC.step;

/** Every person's story ends here. */
export function thin() {
  return null;
}

const circle = (r) => `M ${CX - r} ${CY} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;

/** Every pixel of the art inside disc i's ring: out to its edge (the first, everything) and in to the next disc's. */
function ring(i) {
  const outer = i === 0 ? `M 0 0 H ${ART.w} V ${ART.h} H 0 Z` : circle(RADII[i] + OVERLAP);
  const inner = i + 1 < RADII.length ? ` ${circle(RADII[i + 1])}` : '';
  return `path(evenodd, '${outer}${inner}')`;
}

/**
 * The arcs as ten copies of the art, each cut to one arc's ring, so each can
 * open out from the arcs' centre on its own; still, they are the art itself.
 */
function arcs({ x = ART.x, y = 0 } = {}) {
  const copies = RADII.map((_, i) =>
    art('outro-arcs', `left: 0; top: 0; width: ${ART.w}px; height: ${ART.h}px; clip-path: ${ring(i)}; transform-origin: ${CX}px ${CY}px; --e: cubic-bezier(.16,1,.3,1)`, '', {
      a: 'pop',
      d: ARC.first + (RADII.length - 1 - i) * ARC.step,
      t: ARC.t,
    }),
  ).join('');
  const [attrs, vars] = motion('breathe', LAST_ARC + ARC.t + 200, { t: 4200 });
  return `<div${attrs} style="position: absolute; left: ${x}px; top: ${y}px; width: ${ART.w}px; height: ${ART.h}px; pointer-events: none; transform-origin: ${CX}px ${CY}px; --s: 1.025; ${vars}">${copies}</div>`;
}

/** The brand row (the agentmash mark and name) at `left`, `top`; it fades in. */
function brandRow(left, top) {
  const [fade, fadeVars] = motion('fade', 900, { t: 700 });
  return `<div${fade} style="position: absolute; left: ${left}px; top: ${top}px; height: 73.119px; display: flex; align-items: center; gap: 23.503px; ${fadeVars}">
${logo('agentmash', 'flex-shrink: 0; width: 73.119px; height: 73.119px', 'agentmash')}
${text('agentmash', 41.782, { weight: 500 })}
</div>`;
}

/** The SEE YOU IN 2027 lockup and the line under it, 880 wide at `left`, `top`. */
function closing(left, top) {
  return `<div style="position: absolute; left: ${left}px; top: ${top}px; width: 880px; display: flex; flex-direction: column; align-items: center; gap: 44px;">
<div style="position: relative; flex-shrink: 0; width: 880px; height: 252.32px;">${art('outro-2027', 'left: 0; top: 0; width: 880px; height: 252.32px', 'see you in 2027', { a: 'zoom', d: 500, t: 1000 })}</div>
${text('all your agents, one room', 44, { color: 'rgba(255,255,255,0.7)', a: 'fade', d: 1050, t: 700 })}
</div>`;
}

/**
 * The X frame (Figma 120:748): the brand row and the lockup centred at the
 * top, the arcs rising from below the frame's foot, their centre at 960/1740.
 */
export function renderX() {
  return storyX(key, `${arcs({ x: 960 - CX, y: 1740 - CY })}${brandRow(805.4, 88)}${closing(520, 190)}${footerX({ d: 1200 })}`, { ground: '#03040a' });
}

export function render() {
  return story(key, `${arcs()}${brandRow(385, 303)}${closing(100, 411)}${footer({ d: 1200 })}`, { ground: '#03040a' });
}
