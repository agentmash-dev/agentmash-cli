// 09 · in my own words (Figma 62:220): the word the person typed most, the
// short prompts they kept sending as bubbles sized by rank, the messages they
// sent and their personality. Only when they said yes to counting their words.
// The design's "longest thread" has no data behind it: the sessions the
// messages went to take its place.
//
// Motion: "most used word" fades in, the word comes into focus big with its
// quotes and the "typed N times" chip pops under it while the bars at the top
// right grow down; the phrases pop in one after another, each one's count
// sliding out of it just after; then the bottom tiles rise, the messages
// counting up. The bars shimmer from then on.

import { AGENT_NAMES, C, commas, esc, footer, footerX, motion, noun, pct, plural, story, storyX, text, tile } from './kit.mjs';

export const key = 'words';
export const w = 1080;
export const h = 1920;
export const label = 'in my own words';

const DIM = 'rgba(255,255,255,0.65)';

/** @param {import('../types').WrappedData} d */
export function thin(d) {
  return d.words?.top?.word ? null : 'the words were not counted';
}

// The entrance, in ms after the story opens.
const T = { hero: 0, lead: 120, word: 200, chip: 780, bars: 320, barStep: 110, saying: 90, sayLabel: 820, bubbles: 920, bubbleStep: 150, tiles: 1300 };

// The bars at the word tile's top right: the design's three.
const BAR_FILL = 'linear-gradient(180deg, #ffffff 0%, #ffb3e6 25%, #9a8cff 50%, #2e7bff 75%, rgba(46,123,255,0) 100%)';
const BARS = [
  [760, 345],
  [853.4, 226],
  [946.8, 423],
];

/**
 * The phrase bubbles by rank, the design's three: text size, bubble padding
 * (top, sides, bottom), its fill, the count pill's size and padding, the indent.
 */
const BUBBLES = [
  { size: 84, pad: [25, 50, 32], fill: ['#2e7bff', '#1b2a8a'], count: 46, countPad: [14, 28, 17], indent: 0 },
  { size: 62, pad: [19, 37, 24], fill: ['#7a3bff', '#2e1763'], count: 36, countPad: [11, 22, 14], indent: 70 },
  { size: 44, pad: [13, 26, 17], fill: ['#19b8d8', '#084450'], count: 28, countPad: [8, 17, 11], indent: 30 },
];

const PERSONALITY = { loyalist: 'the loyalist', 'night-owl': 'the night owl', marathoner: 'the marathoner', polyglot: 'the polyglot' };

const nameOf = (d, id) => d.agents.find((a) => a.id === id)?.name ?? AGENT_NAMES[id] ?? id;

/** The personality's name and a line of true facts behind it. */
function personality(d) {
  const type = PERSONALITY[d.personality?.type] ? d.personality.type : 'polyglot';
  const s = d.personality?.stats ?? {};
  const facts = {
    loyalist: () => `${pct(s.topAgentShare)} of tokens on ${esc(nameOf(d, s.topAgent))}`,
    'night-owl': () => `${pct(s.nightShare)} of tokens from midnight to 6 am`,
    marathoner: () => `a ${commas(s.longestStreak)}-day streak, ${plural(s.activeDays, 'day')} active`,
    polyglot: () => `${plural(s.agentsUsed, 'agent')}, ${plural(s.modelsTried, 'model')}`,
  };
  return { name: PERSONALITY[type], line: facts[type]() };
}

const fill = (a, b) => `linear-gradient(90deg, ${a} 0%, ${b} 100%)`;

/** A phrase as a bubble with its count in a white pill beside it: the bubble pops out from its left, the pill slides out of it just after. */
function bubble(p, i) {
  const b = BUBBLES[i];
  const at = T.bubbles + i * T.bubbleStep;
  const [pop, popVars] = motion('pop', at, { t: 720 });
  const [slide, slideVars] = motion('slide-l', at + 200, { t: 760 });
  // above its count pill, so the pill slides out from behind it
  const words = `<div${pop} style="${popVars} position: relative; z-index: 1; transform-origin: 0 50%; display: flex; min-width: 0; padding: ${b.pad[0]}px ${b.pad[1]}px ${b.pad[2]}px; border-radius: 999px; background: ${fill(...b.fill)};">${text(`“${esc(p.text)}”`, b.size, {
    weight: 500,
    fit: true,
    style: 'min-width: 0; overflow-x: clip;',
  })}</div>`;
  const n = `<div${slide} style="${slideVars} display: flex; flex-shrink: 0; padding: ${b.countPad[0]}px ${b.countPad[1]}px ${b.countPad[2]}px; border-radius: 999px; background: #ffffff;">${text(`×${commas(p.count)}`, b.count, { weight: 500, color: C.ground })}</div>`;
  return `<div style="display: flex; align-items: center; gap: 12px; width: 100%; min-width: 0; padding-left: ${b.indent}px;">${words}${n}</div>`;
}

/** A stat tile of the bottom row: label, big value, the line under it. It rises at `at` ms; a number for a value counts up as it lands. */
function stat(label, value, size, sub, { x, bg, at, count = false, y = 1338.91, w = 513, h = 239.091 }) {
  const inner = `${text(label, 28, { color: 'rgba(255,255,255,0.75)' })}
<div style="display: flex; flex-direction: column; gap: 6px; align-items: flex-start; width: 100%; min-width: 0;">
${text(value, size, { weight: 500, fit: true, style: 'max-width: 100%; overflow-x: clip;', ...(count ? { count: true, d: at + 160, t: 700 } : {}) })}
${text(sub, 24, { color: DIM, fit: true, style: 'max-width: 100%; overflow-x: clip;' })}
</div>`;
  return tile(inner, {
    a: 'rise',
    d: at,
    t: 800,
    x,
    y,
    w,
    h,
    fill: bg,
    style: 'display: flex; flex-direction: column; justify-content: space-between; align-items: flex-start; padding: 28px;',
  });
}

/**
 * The word's tile: the bars hanging at its top right, "most used word", the
 * word big with its quotes and the "typed N times" chip. `bars` are the bars'
 * [x, height] and `barW` their width; `wordMax` caps the word's box.
 */
function wordTile(top, { x = 20, y, w = 1040, h, bars: spots = BARS, barW = 93.4, wordMax = 700 }) {
  // the bars grow down one after another, left to right (the tallest is the last), then shimmer
  const bars = spots
    .map(([bx, bh], i) => {
      const [attrs, vars] = motion('grow-down', T.bars + i * T.barStep, { t: 1000 });
      return `<div${attrs} style="position: absolute; left: ${bx}px; top: 0; width: ${barW}px; height: ${bh}px; background-image: ${BAR_FILL}; ${vars}"></div>`;
    })
    .join('');
  const [shimmer, shimmerVars] = motion('shimmer', 2000, { t: 2600 });
  const [pop, popVars] = motion('pop', T.chip, { t: 700 });
  // the word zooms in from large as it comes into focus (a wrapper: one animation per element),
  // on a softer curve than the default so the zoom reads; the word's blur inherits it through --e
  const [zoom, zoomVars] = motion('zoom', T.word, { t: 1300, e: 'cubic-bezier(.33,1,.68,1)' });
  return tile(
    `<div${shimmer} style="position: absolute; left: -1.5px; top: -1.5px; width: ${w}px; height: ${h}px; --o: 0.7; ${shimmerVars}">${bars}</div>
${text('most used word', 40, { color: DIM, style: 'position: relative;', a: 'fade', d: T.lead, t: 600 })}
<div${zoom} style="position: relative; display: flex; min-width: 0; max-width: 100%; transform-origin: 0 55%; ${zoomVars}">${text(`“${esc(top.word)}”`, 170, { weight: 500, fit: true, style: `position: relative; line-height: 1.15; max-width: ${wordMax}px; overflow-x: clip;`, a: 'blur', d: T.word, t: 1300 })}</div>
<div${pop} style="position: relative; display: flex; padding: 10px 20px 13px; border-radius: 999px; background: #2e3bff; transform-origin: 0 50%; ${popVars}">${text(`typed ${plural(top.count, 'time')}`, 34, { weight: 500 })}</div>`,
    { a: 'rise', d: T.hero, t: 760, x, y, w, h, style: 'display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 16px; padding: 32px;' }
  );
}

/** The phrases' tile: "you kept saying" and a bubble for each. */
const sayingTile = (phrases, place) =>
  tile(`${text('you kept saying', 40, { color: DIM, a: 'fade', d: T.sayLabel, t: 600 })}${phrases.map((p, i) => bubble(p, i)).join('')}`, {
    a: 'rise',
    d: T.saying,
    t: 820,
    ...place,
    style: 'display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 20px; padding: 32px;',
  });

/** The two stat tiles: the messages sent and the personality. */
function statTiles(d, at, places) {
  const prompts = Math.max(0, Math.round(Number(d.words.prompts) || 0));
  const sessions = Math.max(0, Math.round(Number(d.sessions) || 0));
  const sent = stat(`${noun(prompts, 'message')} sent`, commas(prompts), 76, `across ${plural(sessions, 'session')}`, {
    ...places[0],
    at,
    count: true,
    bg: 'linear-gradient(180deg, rgba(34,37,128,0.95) 0%, rgba(10,11,38,0.95) 100%)',
  });
  const p = personality(d);
  const who = stat('personality', p.name, 54, p.line, { ...places[1], at: at + 90, bg: 'linear-gradient(180deg, rgba(88,21,81,0.95) 0%, rgba(24,8,27,0.95) 100%)' });
  return `${sent}${who}`;
}

const phrasesOf = (d) => (d.words.phrases ?? []).filter((p) => p?.text && p.count > 0).slice(0, 3);

/**
 * The X frame (Figma 120:650): the word over the two stat tiles on the left
 * half, the phrases on the right. With no phrases the word runs the width and
 * the stat tiles share the row under it.
 * @param {import('../types').WrappedData} d
 */
export function renderX(d) {
  const phrases = phrasesOf(d);
  const w = phrases.length ? 913 : 1840;
  // the design's bars, 112.5 wide, held to the tile's right edge
  const bars = [
    [w - 337.3, 415.7],
    [w - 224.8, 272.3],
    [w - 112.3, 509.6],
  ];
  const word = wordTile(d.words.top, { x: 40, y: 40, w, h: 593, bars, barW: 112.5, wordMax: phrases.length ? 846 : 1300 });
  const saying = phrases.length ? sayingTile(phrases, { x: 967, y: 40, w: 913, h: 860 }) : '';
  const at = phrases.length ? T.tiles : T.tiles - 300;
  const places = phrases.length
    ? [
        { x: 40, y: 647, w: 449.5, h: 253 },
        { x: 503.5, y: 647, w: 449.5, h: 253 },
      ]
    : [
        { x: 40, y: 647, w: 913, h: 253 },
        { x: 967, y: 647, w: 913, h: 253 },
      ];
  return storyX(key, `${word}${saying}${statTiles(d, at, places)}${footerX({ d: at + 260 })}`, {
    glows: [
      [1224, -69, 680, 640, '#2e3bff', 0.52, 150],
      [62, 220, 480, 640, '#7a3bff', 0.44, 160],
      [1406, 371, 460, 480, '#19c8ff', 0.36, 160],
      [640, 664, 640, 320, '#c23bff', 0.28, 160],
    ],
  });
}

/** @param {import('../types').WrappedData} d */
export function render(d) {
  const phrases = phrasesOf(d);
  // with no phrases the word's tile runs down to where theirs would end
  const wordH = phrases.length ? 492.182 : 1324.91 - 200;
  const word = wordTile(d.words.top, { y: 200, h: wordH });
  const saying = phrases.length ? sayingTile(phrases, { y: 706.18, h: 618.727 }) : '';
  // with no phrases the tiles come up sooner, right after the word
  const at = phrases.length ? T.tiles : T.tiles - 300;
  const tiles = statTiles(d, at, [{ x: 20 }, { x: 547 }]);

  return story(key, `${word}${saying}${tiles}${footer({ d: at + 260 })}`, {
    glow: { name: 'words-glow', style: 'left: -230px; top: -24px; width: 1600px; height: 1943.91px' },
  });
}
