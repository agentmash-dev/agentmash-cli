// What every glow story shares. The glow stories are the "wrapped · glow grid"
// design (Figma nGuOvQ9y1lNMyiaXLX4GTv, page 36:220): twelve 1080x1920 stories
// on #050506, rounded tiles over soft colour glows, Manrope. A story module is
// a plain function from WrappedData to an HTML string laid out in the design's
// own pixels (1080 wide), so a value read off the Figma frame goes straight in.
//
// Images are attached at mount time, never inlined in the markup:
// img[data-logo] from the LOGOS map (assets/logos), img[data-art] from the ART
// map (every file in assets/glow, by name without .svg).

export * from '../format.mjs';
import { esc } from '../format.mjs';

/** Agent display names, for stories that only hold an id. */
export const AGENT_NAMES = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity',
};

/** Agents with a token count, in the data's order (most tokens first). */
export const counted = (data) => data.agents.filter((a) => a.tokens != null && a.tokens > 0);

export const W = 1080;
export const H = 1920;

/** The design's palette: grounds, text and the glow colours the stories reuse. */
export const C = {
  ground: '#050506',
  well: '#0c0c11',
  tileLine: 'rgba(255,255,255,0.08)',
  white: '#ffffff',
  plate: '#f3f3f6',
  dim: 'rgba(255,255,255,0.65)',
  faint: 'rgba(255,255,255,0.6)',
  violet: '#7a3bff',
  lilac: '#b79cff',
  pink: '#ff3d8b',
  orange: '#ff6a1f',
  amber: '#ffc24a',
  cyan: '#19c8ff',
  blue: '#2e7bff',
  green: ['#0e4429', '#006d32', '#26a641', '#39d353'],
};

/** Tracking the design sets on Manrope: -3% of the size. */
export const track = (size) => `${(-0.03 * size).toFixed(2)}px`;

/**
 * Motion for one element (glow.css): ` data-a="rise"` and the style vars
 * that time it. motion('rise', 240) -> [' data-a="rise"', '--d: 240ms;'];
 * put the first among the element's attributes and the second in its style.
 * `count` marks a number that counts up to its text while the story plays.
 */
/** Joins style declarations that may or may not end in a semicolon. */
const decl = (...parts) => parts.map((p) => String(p || '').trim().replace(/;$/, '')).filter(Boolean).join('; ') + ';';

export function motion(a, d = 0, { t, e, count = false } = {}) {
  if (!a && !count) return ['', ''];
  const attrs = `${a ? ` data-a="${a}"` : ''}${count ? ' data-count' : ''}`;
  const vars = `--d: ${d}ms;${t ? ` --t: ${t}ms;` : ''}${e ? ` --e: ${e};` : ''}`;
  return [attrs, vars];
}

/**
 * A text run in the design's type: Manrope 400 (regular) or 500 (medium),
 * tracked -3%. `a`/`d`/`t` give it an entrance (glow.css), `count` makes its
 * number count up.
 */
export function text(content, size, { weight = 400, color = C.white, style = '', fit = false, tag = 'p', a = null, d = 0, t, count = false } = {}) {
  const [attrs, vars] = motion(a, d, { t, count });
  return `<${tag}${fit ? ' data-fit' : ''}${attrs} style="margin: 0; font-size: ${size}px; line-height: 1; font-weight: ${weight}; letter-spacing: ${track(size)}; color: ${color}; ${decl('white-space: nowrap', style, vars)}">${content}</${tag}>`;
}

/** A piece of the story's art from the ART map (assets/glow/<name>.svg); `a`/`d`/`t` give it motion. */
export function art(name, style, alt = '', { a = null, d = 0, t } = {}) {
  const [attrs, vars] = motion(a, d, { t });
  return `<img data-art="${esc(name)}"${attrs} alt="${esc(alt)}" style="position: absolute; display: block; max-width: none; ${decl('pointer-events: none', style, vars)}">`;
}

/** An official logo from the LOGOS map. Never recoloured, cropped or redrawn. */
export function logo(key, style, alt = '') {
  return `<img data-logo="${esc(key)}" alt="${esc(alt)}" style="display: block; max-width: none; ${style}">`;
}

// The logo files' proportions (width over height), so a logo set by its
// longer side keeps its shape the way the design's components do.
const ASPECT = { 'claude-code': 1024 / 644, gemini: 1017 / 1024 };

/** [width, height] of a logo whose longer side is `size`. */
export function logoBox(key, size) {
  const a = ASPECT[key] ?? 1;
  return a >= 1 ? [size, size / a] : [size * a, size];
}

/**
 * The design's logo tile: the official logo centred on a #f3f3f6 rounded
 * square (the stories' only plate, used for every agent on a dark ground).
 * tile 84 / radius 24 / logo 56 is the design's common size.
 */
export function logoTile(key, { tile = 84, radius = 24, size = Math.round(tile * 2 / 3), style = '' } = {}) {
  const [w, h] = logoBox(key, size);
  return `<div style="display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: ${tile}px; height: ${tile}px; border-radius: ${radius}px; background: ${C.plate};${style ? ` ${style}` : ''}">${logo(key, `width: ${w.toFixed(1)}px; height: ${h.toFixed(1)}px`)}</div>`;
}

/**
 * The design's tile: a rounded panel with a hairline edge and the dark
 * top-to-bottom fill, placed absolutely. `fill` overrides the background
 * (a gradient tile), `style` adds layout (padding, flex) for its content.
 */
export function tile(inner, { x = 20, y, w = 1040, h, radius = 44, fill, style = '', a = null, d = 0, t }) {
  const bg = fill ?? 'linear-gradient(180deg, rgba(21,21,27,0.9) 0%, rgba(10,10,14,0.94) 100%)';
  // border-box: the fill runs under the 1.5px edge, as in Figma, instead of repeating its last colour there
  const [attrs, vars] = motion(a, d, { t });
  return `<div class="g-tile"${attrs} style="left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px; border-radius: ${radius}px; background: ${bg}; ${decl('background-origin: border-box', style, vars)}">${inner}</div>`;
}

/** The AGENTMASH WRAPPED bar every story ends on (the design's footer, 20/1592, 1040x128); it rises in last unless `d` says when, and sits lower with `y`. */
export function footer({ d = 900, y = 1592 } = {}) {
  return art('footer', `left: 20px; top: ${y}px; width: 1040px; height: 128px`, '', { a: 'rise', d });
}

/** The whole story: the ground, the story's glow art behind everything (slowly drifting), then its tiles. */
export function story(key, inner, { glow = null, ground = C.ground } = {}) {
  const g = glow ? art(glow.name, glow.style, '', { a: glow.a ?? 'drift', d: glow.d ?? 0, t: glow.t }) : '';
  return `<div class="g-story" data-story="${esc(key)}" style="background: ${ground}">${g}${inner}</div>`;
}

// ── the X post: the same stories laid out at 16:9 ──────────────────────────
// "x export · 16:9 · 1920×1080" in the design (Figma 119:244): each story's
// tiles rearranged on a 1920x1080 frame with a 40px margin, the footer bar
// 1840 wide at its foot, and the glows drawn as the design's blurred
// ellipses. A module's renderX(d) writes it in the frame's own pixels.

export const XW = 1920;
export const XH = 1080;

/** The AGENTMASH WRAPPED bar along the X frame's foot (the design's 40/914, 1840x126). */
export function footerX({ d = 900 } = {}) {
  return art('footer-wide', 'left: 40px; top: 914px; width: 1840px; height: 126px', '', { a: 'rise', d });
}

/** '#ff6a1f', 0.5 -> 'rgba(255,106,31,0.5)'. */
const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/**
 * The X frame's glows: the design's ellipses, each [x, y, w, h, colour,
 * alpha, blur], soft as its layer blur (CSS blurs by about half of Figma's
 * radius). They come up together at the start and stay.
 */
export function glowsX(list, { d = 0, t = 1200 } = {}) {
  const [attrs, vars] = motion('fade', d, { t });
  const spots = list
    .map(([x, y, w, h, color, alpha, blur]) => `<div style="position: absolute; left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px; border-radius: 50%; background: ${rgba(color, alpha)}; filter: blur(${Math.round(blur / 2)}px);"></div>`)
    .join('');
  return `<div${attrs} style="position: absolute; left: 0; top: 0; width: ${XW}px; height: ${XH}px; pointer-events: none; ${vars}">${spots}</div>`;
}

/** The whole X frame: 1920x1080 on the ground, its glows behind everything, then its tiles. */
export function storyX(key, inner, { glows = [], ground = C.ground } = {}) {
  return `<div class="g-story g-x" data-story="${esc(key)}" style="background: ${ground}">${glows.length ? glowsX(glows) : ''}${inner}</div>`;
}

/**
 * A portrait piece drawn in its own pixels and shown at `k` of its size: the
 * X frame's tiles are narrower (913 of 1040), so a drawing that only has to
 * shrink (the network, the dial, the heads-up) is the same drawing scaled.
 */
export function scaled(inner, { x = 0, y = 0, w, h, k }) {
  return `<div style="position: absolute; left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px; transform: scale(${k}); transform-origin: 0 0;">${inner}</div>`;
}
