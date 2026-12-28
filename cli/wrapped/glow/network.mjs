// 06 · network (Figma 61:248): the agents the person moved between, placed
// around the agentmash mark, a link for every pair they switched between
// (thicker and brighter the more they did), the busiest pair in words.
//
// Motion: the title fades in over the panel, the agentmash mark pops in the
// centre, the agents pop in around it in rank order, then the links draw from
// the busiest to the quietest, each count pill popping as its link lands;
// last the bottom tile rises with its jumps counting up.

import { C, art, commas, esc, footer, footerX, logo, logoTile, motion, noun, scaled, story, storyX, text, thisYear, tile } from './kit.mjs';
import { drop, family } from './top-agent.mjs';

export const key = 'network';
export const w = 1080;
export const h = 1920;
export const label = 'network';

// the art's frame is the panel's (1040 x 745.273); the agentmash mark's centre
const CX = 520;
const CY = 400;

// the timeline (ms): the mark, the first agent and the gap between agents;
// the first link, the gap between links and how long one takes to draw
const MARK = 240;
const NODE = 400;
const NODE_GAP = 80;
const LINK_GAP = 70;
const DRAW = 480;

/**
 * Node centres by how many agents there are, in rank order (most tokens
 * first, clockwise from the top). Five is the design's pentagon; two to four
 * sit on the same frame.
 */
const PLACES = {
  2: [[250, 400], [790, 400]],
  3: [[520, 125], [760, 560], [280, 560]],
  4: [[330, 205], [710, 205], [710, 590], [330, 590]],
  5: [[520, 125], [790, 303], [686, 599], [354, 599], [250, 303]],
};

/** The agents the person switched between, in rank order, and the pairs among them, most first. */
function graph(d) {
  const rank = new Map(d.agents.map((a, i) => [a.id, i]));
  const pairs = d.switches.pairs.filter((p) => p.count > 0 && p.a !== p.b && rank.has(p.a) && rank.has(p.b));
  const ids = new Set(pairs.flatMap((p) => [p.a, p.b]));
  const nodes = d.agents.filter((a) => ids.has(a.id)).slice(0, 5);
  const kept = new Set(nodes.map((a) => a.id));
  const links = pairs
    .filter((p) => kept.has(p.a) && kept.has(p.b))
    .map((p) => (rank.get(p.a) <= rank.get(p.b) ? p : { a: p.b, b: p.a, count: p.count }))
    .sort((x, y) => y.count - x.count);
  return { nodes, links };
}

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  if (d.switches.total <= 0) return 'no switches between agents';
  return graph(d).nodes.length < 2 ? 'fewer than two agents to switch between' : null;
}

/**
 * A count pill centred on a point: the busiest pair's 36px, the rest 28px.
 * It pops at `d` about its centre, on a frame-sized wrapper (the pill's own
 * transform centres it, and an entrance would replace that).
 */
function pill(n, x, y, big, d) {
  const size = big ? 36 : 28;
  const [pop, vars] = motion('pop', d, { t: 560, e: 'cubic-bezier(.34,1.4,.64,1)' });
  return `<div${pop} style="position: absolute; left: 0; top: 0; width: 1040px; height: 745.273px; transform-origin: ${x.toFixed(1)}px ${y.toFixed(1)}px; ${vars}"><div style="position: absolute; left: ${x.toFixed(1)}px; top: ${y.toFixed(1)}px; transform: translate(-50%, -50%); display: flex; padding: 8px 16px 10px; border-radius: 999px; background: ${C.ground}; border: 1.5px solid rgba(255,255,255,0.14);">${text(commas(n), size, { weight: 500 })}</div></div>`;
}

/** When link i starts to draw: once every agent is in, busiest first. */
const linkTime = (nodes) => (i) => NODE + (nodes.length - 1) * NODE_GAP + 200 + i * LINK_GAP;

/** The bottom tile's words: the busiest pair's jumps, big, and every switch of the year under them. */
function heroWords(d, nodes, links, rise) {
  const top = links[0];
  const nameOf = (id) => esc(nodes.find((a) => a.id === id).name);
  const total = d.switches.total;
  return `<div style="display: flex; flex-direction: column; width: 100%;">${text(`${commas(top.count)} ${noun(top.count, 'jump')} between`, 80, { weight: 500, count: true, d: rise + 120, t: 600 })}${text(`${nameOf(top.a)} and ${nameOf(top.b)}`, 80, {
    weight: 500,
    fit: true,
    style: `width: 100%; overflow-x: clip;${drop(`${nameOf(top.a)}${nameOf(top.b)}`, 8)}`,
  })}</div>${text(`you switched agents ${commas(total)} ${noun(total, 'time')} ${esc(thisYear(d.period))}`, 38, { color: C.dim, fit: true, style: 'width: 100%; overflow-x: clip', a: 'fade', d: rise + 420, t: 700 })}`;
}

/**
 * The X frame (Figma 120:444): the network on the left half, the same drawing
 * at 913 of its 1040 (the design's tiles and names are the story's at that
 * scale), the title and the busiest pair on the right.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const { nodes, links } = graph(d);
  const linkAt = linkTime(nodes);
  const k = 913 / 1040;
  const net = tile(scaled(drawing(d), { x: -1.5, y: 101.3, w: 1040, h: 745.273, k }), {
    x: 40,
    y: 40,
    w: 913,
    h: 860,
    fill: 'linear-gradient(180deg, rgba(12,20,54,0.96) 0%, rgba(6,8,26,0.96) 100%)',
    a: 'fade',
    d: 60,
    t: 500,
  });
  const title = tile(text('how you moved between agents', 44, { weight: 500 }), {
    x: 967,
    y: 40,
    w: 913,
    h: 113,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; padding: 28px;',
    a: 'fade',
    d: 0,
    t: 600,
  });
  const rise = Math.min(linkAt(links.length - 1), linkAt(0) + 420);
  const hero = tile(heroWords(d, nodes, links, rise), {
    x: 967,
    y: 167,
    w: 913,
    h: 733,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 18px; padding: 32px;',
    a: 'rise',
    d: rise,
    t: 800,
  });
  return storyX(key, `${net}${title}${hero}${footerX({ d: rise + 300 })}`, {
    glows: [
      [530, 33, 860, 720, '#2e5bff', 0.5, 150],
      [786, 91, 420, 320, '#ff6a1f', 0.44, 130],
      [44, 442, 480, 480, '#7a3bff', 0.41, 160],
      [1413, 533, 480, 440, '#19c8ff', 0.36, 160],
    ],
  });
}

/** The graph in the panel's own 1040 x 745.273 box: the links, the agentmash mark, the agents and the busiest links' counts. */
function drawing(d) {
  const { nodes, links } = graph(d);
  const at = new Map(nodes.map((a, i) => [a.id, PLACES[nodes.length][i]]));
  const max = links[0].count;
  const linkAt = linkTime(nodes);

  // links: width 3..27 and opacity .35..1 by count over the busiest pair's,
  // as the design's 312 / 141 / 64 / 38 / 22 / 9 / 6 links measure; centre to
  // centre, a gradient from one agent's colour to the other's
  const defs = [];
  const lines = links.map((p, i) => {
    const [x1, y1] = at.get(p.a);
    const [x2, y2] = at.get(p.b);
    const r = p.count / max;
    defs.push(`<linearGradient id="nw-${i}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${family(p.a).edge}"/><stop offset="1" stop-color="${family(p.b).edge}"/></linearGradient>`);
    // drawn from the higher-ranked agent towards the other
    const [draw, vars] = motion('draw', linkAt(i), { t: DRAW, e: 'cubic-bezier(.45,0,.2,1)' });
    return `<line${draw} x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" pathLength="1" stroke-dasharray="1" style="--len: 1; ${vars}" stroke="url(#nw-${i})" stroke-width="${(3 + 24 * r).toFixed(2)}" stroke-linecap="round" opacity="${i === 0 ? 1 : (0.35 + 0.65 * r).toFixed(3)}"/>`;
  });
  const svg = `<svg width="1040" height="745.273" viewBox="0 0 1040 745.273" style="position: absolute; left: 0; top: 0; overflow: visible;"><defs>${defs.join('')}</defs>${lines.join('')}</svg>`;

  const [markPop, markVars] = motion('pop', MARK, { t: 700 });
  const mark = logo('agentmash', `position: absolute; left: ${CX - 40}px; top: ${CY - 40}px; width: 80px; height: 80px; ${markVars}`, 'agentmash').replace('<img ', `<img${markPop} `);

  // each agent: its logo tile and its name, above the tile for a node at the
  // top of the frame and below it for the rest
  // in rank order, each tile popping and its name fading in just after
  const agents = nodes
    .map((a, i) => {
      const [x, y] = at.get(a.id);
      const above = y < CY - 150;
      const d = NODE + i * NODE_GAP;
      const name = text(esc(a.name), 26, { weight: 500, fit: true, style: 'width: 100%; overflow-x: clip; text-align: center', a: 'fade', d: d + 140, t: 500 });
      const [pop, vars] = motion('pop', d, { t: 640 });
      const node = logoTile(a.logo, { tile: 96, radius: 27, size: 64, style: `position: absolute; left: ${x - 48}px; top: ${y - 48}px; ${vars}` }).replace('<div ', `<div${pop} `);
      return `${node}<div style="position: absolute; left: ${x - 130}px; top: ${above ? y - 86 : y + 60}px; width: 260px;">${name}</div>`;
    })
    .join('');

  // the four busiest links carry their counts at their middles; a middle on
  // the mark (a diagonal, two agents) moves the count towards the first agent
  const counts = links
    .slice(0, 4)
    .map((p, i) => {
      const [x1, y1] = at.get(p.a);
      const [x2, y2] = at.get(p.b);
      const mid = Math.hypot((x1 + x2) / 2 - CX, (y1 + y2) / 2 - CY) < 80;
      const t = mid ? 0.3 : 0.5;
      // it pops as its link's line reaches it
      return pill(p.count, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, i === 0, linkAt(i) + Math.round(DRAW * 0.6));
    })
    .join('');
  return `${svg}${mark}${agents}${counts}`;
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const { nodes, links } = graph(d);
  const linkAt = linkTime(nodes);

  const title = tile(text('how you moved between agents', 44, { weight: 500 }), {
    y: 200,
    h: 112.545,
    style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; padding: 28px;',
    a: 'fade',
    d: 0,
    t: 600,
  });
  const net = tile(`<div style="position: absolute; left: -1.5px; top: -1.5px; width: 1040px; height: 745.273px;">${drawing(d)}</div>`, {
    y: 326.55,
    h: 745.273,
    fill: 'linear-gradient(180deg, rgba(12,20,54,0.96) 0%, rgba(6,8,26,0.96) 100%)',
    a: 'fade',
    d: 60,
    t: 500,
  });

  // the bottom tile rises as the quietest links draw, its jumps counting up
  const rise = Math.min(linkAt(links.length - 1), linkAt(0) + 420);
  const hero = tile(
    heroWords(d, nodes, links, rise),
    { y: 1085.82, h: 492.182, style: 'display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 18px; padding: 32px;', a: 'rise', d: rise, t: 800 },
  );

  // the glow comes up with the links, the network lighting up as it connects,
  // and is full as the bottom tile lands over its lower half (so that half
  // never shows bare); on a wrapper, so it keeps its drift (which names its
  // own length, custom properties being inherited)
  const [fade, fadeVars] = motion('fade', linkAt(0), { t: 1200, e: 'cubic-bezier(.4,0,.2,1)' });
  const glow = `<div${fade} style="position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; ${fadeVars}">${art('network-glow', 'left: -240px; top: 0; width: 1570px; height: 1920px', '', { a: 'drift', t: 9000 })}</div>`;

  return story(key, `${glow}${title}${net}${hero}${footer({ d: rise + 300 })}`);
}
