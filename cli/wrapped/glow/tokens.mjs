// 02 · tokens (Figma 60:269): the year's tokens in big type, then one capsule
// per agent filled to its share of them, most first.

import { C, esc, footer, footerX, logoTile, motion, pct, short, story, storyX, text, tile, word } from './kit.mjs';

export const key = 'tokens';
export const w = 1080;
export const h = 1920;
export const label = 'tokens';

/** Each agent's capsule fill, top to bottom, as the design draws it. */
const FILL = {
  'claude-code': 'linear-gradient(180deg, #ffc24a 0%, #b8ffd9 45%, #ff3d8b 100%)',
  codex: 'linear-gradient(180deg, #c9ccff 0%, #4b55ff 100%)',
  cursor: 'linear-gradient(180deg, #e7eaf2 0%, #7c8496 100%)',
  gemini: 'linear-gradient(180deg, #b8f6ff 0%, #19b8d8 100%)',
  antigravity: 'linear-gradient(180deg, #e2ccff 0%, #7a3bff 100%)',
};

const CAPSULE = 722;
// a share too small to see still shows as a sliver at the capsule's foot
const MIN_FILL = 14;
// the design's five 150px capsules spread over the tile's 973px inside
const GAP = (973 - 5 * 150) / 4;

/** @param {import('../types').WrappedData} d */
const counted = (d) =>
  d.agents
    .filter((a) => (a.tokens ?? 0) > 0)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 5);

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  return counted(d).length ? null : 'no agent has token counts';
}

// The motion, about 2.2 s: the hero tile rises, its label fades, the year's
// total blurs into focus counting up; the capsules' tile rises, then each
// capsule fills from its foot, the biggest agent first, 110 ms apart; each
// logo pops under its capsule as the fill gets going, its tokens count up
// and its share fades in last. The biggest fill keeps a slow shimmer.
const STEP = 110;
const FILL_AT = 560;

// the capsule's hairline is drawn over its fill, as the design's stroke is
/**
 * An agent's capsule with its logo, tokens and share under it, at `k` of the
 * design's size (the X frame's capsules are 129.2 of the story's 150).
 * @param {import('../types').AgentStat} a
 */
function column(a, i, k = 1) {
  const cap = CAPSULE * k;
  const cw = 150 * k;
  const fill = Math.min(cap, Math.max(MIN_FILL * k, Math.round(a.share * cap)));
  const at = FILL_AT + i * STEP;
  const [growA, growV] = motion('grow-y', at, { t: 1000 });
  // the shimmer sits on a box round the fill, so the fill's grow keeps its own transform
  const [liveA, liveV] = i === 0 ? motion('shimmer', 2300, { t: 2600 }) : ['', ''];
  const [popA, popV] = motion('pop', at + 160, { t: 640 });
  const tileSize = 84 * k;
  return `<div style="display: flex; flex-direction: column; align-items: center; gap: ${(20 * k).toFixed(2)}px; flex-shrink: 0;">
<div style="position: relative; width: ${cw.toFixed(2)}px; height: ${cap.toFixed(2)}px; flex-shrink: 0; overflow: hidden; border-radius: ${(cw / 2).toFixed(2)}px; background: ${C.well};"><div${liveA} style="position: absolute; inset: 0;${liveV ? ` --o: 0.8; ${liveV}` : ''}"><div${growA} style="position: absolute; left: 0; bottom: 0; width: ${cw.toFixed(2)}px; height: ${fill.toFixed(2)}px; background: ${FILL[a.id] ?? FILL.cursor}; ${growV}"></div></div><div style="position: absolute; inset: 0; border-radius: ${(cw / 2).toFixed(2)}px; border: 1.5px solid rgba(255,255,255,0.1);"></div></div>
<div${popA} style="flex-shrink: 0; ${popV}">${logoTile(a.logo, { tile: tileSize, radius: 24 * k, size: Math.round(tileSize * 2 / 3) })}</div>
${text(short(a.tokens), 40 * k, { weight: 500, a: 'fade', d: at + 240, t: 560, count: true })}
${text(pct(a.share), 28 * k, { color: C.faint, a: 'fade', d: at + 520, t: 600 })}
</div>`;
}

/** The hero's three lines: the lead, the year's total big, what it was across. */
function heroLines(d, agents, max) {
  // the cover's start, so the story names one date (the cover's subtitle): the year, the first use, or the first day on disk
  const p = d.period;
  const since = p.allYear || !p.short ? null : p.firstUse && p.firstUseLabel ? p.firstUseLabel : p.sinceLabel;
  const lead = since ? `since ${esc(since)} you burned` : 'this year you burned';
  const across = agents.length === 1 ? `tokens with ${esc(agents[0].name)}` : `tokens across ${word(agents.length)} agents`;
  return `${text(lead, 40, { color: C.dim, a: 'fade', d: 120, t: 600 })}${text(short(d.total.total), 200, { weight: 500, fit: true, style: `max-width: ${max}px`, a: 'blur', d: 220, t: 820, count: true })}${text(across, 40, { color: C.dim, fit: true, style: `max-width: ${max}px`, a: 'fade', d: 620, t: 600 })}`;
}

/**
 * The X frame (Figma 120:287): the total on the left half, the capsules on the right.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const agents = counted(d);
  const hero = tile(heroLines(d, agents, 846), {
    x: 40,
    y: 40,
    w: 913,
    h: 860,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 8px; padding: 32px;',
    a: 'rise',
    d: 0,
    t: 760,
  });
  const k = 129.2 / 150;
  const bars = tile(agents.map((a, i) => column(a, i, k)).join(''), {
    x: 975.6,
    y: 40,
    w: 895.9,
    h: 860,
    radius: 37.9,
    style: 'display: flex; align-items: flex-end; justify-content: center; gap: 48px; padding: 27.6px;',
    a: 'rise',
    d: 260,
    t: 820,
  });
  return storyX(key, `${hero}${bars}${footerX({ d: FILL_AT + agents.length * STEP + 300 })}`, {
    glows: [
      [19, 295, 460, 760, '#ff3d8b', 0.47, 150],
      [89, 329, 320, 400, '#ffc24a', 0.44, 130],
      [1280, 516, 640, 520, '#2e7bff', 0.47, 170],
      [1310, -44, 580, 460, '#7a3bff', 0.47, 160],
      [600, 196, 720, 260, '#19c8ff', 0.3, 150],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const agents = counted(d);
  const hero = tile(heroLines(d, agents, 973), {
    y: 200,
    h: 365.636,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 8px; padding: 32px;',
    a: 'rise',
    d: 0,
    t: 760,
  });

  // the capsules keep the design's width and spacing; fewer agents centre the group
  const bars = tile(agents.map((a, i) => column(a, i)).join(''), {
    y: 579.64,
    h: 998.364,
    style: `display: flex; align-items: flex-end; justify-content: center; gap: ${GAP}px; padding: 32px;`,
    a: 'rise',
    d: 260,
    t: 820,
  });

  return story(key, `${hero}${bars}${footer({ d: FILL_AT + agents.length * STEP + 300 })}`, {
    glow: { name: 'tokens-glow', style: 'left: -240px; top: -60px; width: 1630px; height: 1980px' },
  });
}
