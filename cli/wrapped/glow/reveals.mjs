// How each story opens: its own reveal, flat and in its own colours, played
// by the player when the story comes on (forward or back). Two kinds:
//
// - curtain: shapes in the story's colours sweep in over the story leaving,
//   cover the screen, and sweep on out of it with the new story under them
//   (the player swaps the stories while they cover). A shape is drawn in the
//   story's own 1080x1920 pixels and moves from `from` to its place (held
//   between 40% and 60% of the reveal) and on to `to`, `d` ms late.
// - clip: the new story comes in on top of the old one through a growing
//   shape (`from` -> `to`, clip-path), or round the dial like a clock hand
//   (`sweep`), with optional rings that ride out with its edge.
//
// Quick and solid, as Wrapped's: hard in-out easing, a short hold, no fades.
//
// Each story's reveal echoes what it shows: the tokens' capsules, the eras'
// month bars, the network's rings, the peak hour's clock hand.

const T = 720;

const range = (n) => Array.from({ length: n }, (_, i) => i);
const grad = (a, b, deg = 180) => `linear-gradient(${deg}deg, ${a} 0%, ${b} 100%)`;

// vertical columns that rise through the screen, left to right (a W x H screen)
function columns(colors, { round = true, stagger = 34, W = 1080, H = 1920, travel = 2100 } = {}) {
  const w = W / colors.length;
  return range(colors.length).map((i) => ({
    x: i * w - 1,
    y: -w / 2,
    w: w + 2,
    h: H + w,
    r: round ? w / 2 : 0,
    bg: colors[i],
    from: `translateY(${travel}px)`,
    to: `translateY(${-travel}px)`,
    d: i * stagger,
  }));
}

// horizontal bands that cross the screen, top to bottom (a W x H screen)
function bands(colors, { dir = 1, stagger = 40, W = 1080, H = 1920, travel = 1400 } = {}) {
  const h = H / colors.length;
  return range(colors.length).map((i) => ({
    x: dir > 0 ? -h / 2 : 0,
    y: i * h - 1,
    w: W + h / 2,
    h: h + 2,
    r: h / 2,
    bg: colors[i],
    from: `translateX(${-dir * travel}px)`,
    to: `translateX(${dir * travel}px)`,
    d: i * stagger,
  }));
}

export const REVEALS = {
  // the white tile with the mark opens into the story
  cover: { type: 'clip', ms: 760, from: 'inset(200px 195px 1101px 196px round 44px)', to: 'inset(0px 0px 0px 0px round 0px)' },

  // the five capsules, each in its agent's colours, rise through the screen
  tokens: {
    type: 'curtain',
    ms: T,
    shapes: columns([
      grad('#ffc24a', '#ff3d8b'),
      grad('#c9ccff', '#4b55ff'),
      grad('#e7eaf2', '#7c8496'),
      grad('#b8f6ff', '#19b8d8'),
      grad('#e2ccff', '#7a3bff'),
    ]),
  },

  // the agents' rows sweep across, one after another
  spent: {
    type: 'curtain',
    ms: T,
    shapes: bands([grad('#ff6a1f', '#7a3414', 90), grad('#4b55ff', '#1f2a9a', 90), grad('#9aa1b2', '#3a3f4b', 90), grad('#19c8ff', '#0f6f7a', 90), grad('#b79cff', '#4a2a9a', 90)]),
  },

  // the number one agent's tile opens out to the whole story
  'top-agent': { type: 'clip', ms: 700, from: 'inset(200px 195px 1101px 196px round 44px)', to: 'inset(0px 0px 0px 0px round 0px)' },

  // the two sides close in from left and right, meet, then part up and down
  rivalry: {
    type: 'curtain',
    ms: T,
    shapes: [
      { x: -1, y: 0, w: 542, h: 1920, r: 0, bg: grad('#ff6a1f', '#5e2814'), from: 'translateX(-560px)', to: 'translateY(-1960px)', d: 0 },
      { x: 539, y: 0, w: 542, h: 1920, r: 0, bg: grad('#4b55ff', '#0b2c8f'), from: 'translateX(560px)', to: 'translateY(1960px)', d: 0 },
    ],
  },

  // the graph's rings ripple out from its centre and the story with them
  network: {
    type: 'clip',
    ms: 760,
    from: 'circle(0px at 540px 726px)',
    to: 'circle(2250px at 540px 726px)',
    rings: { cx: 540, cy: 726, colors: ['#e2ccff', '#7a3bff', '#2e7bff', '#19c8ff'] },
  },

  // the months rise like an equalizer, grey for the first era, then orange
  eras: {
    type: 'curtain',
    ms: T,
    shapes: columns([...range(4).map(() => grad('#f3f3f6', '#7c8496')), ...range(8).map(() => grad('#ffc24a', '#ff6a1f'))], { stagger: 14 }),
  },

  // two agents head for the same file from both sides and pass
  agentmash: {
    type: 'curtain',
    ms: T,
    shapes: [
      { x: -40, y: -1, w: 1160, h: 962, r: 0, bg: grad('#ffc24a', '#ff6a1f', 90), from: 'translateX(-1200px)', to: 'translateX(1200px)', d: 0 },
      { x: -40, y: 959, w: 1160, h: 962, r: 0, bg: grad('#2e7bff', '#c9ccff', 90), from: 'translateX(1200px)', to: 'translateX(-1200px)', d: 30 },
    ],
  },

  // the phrases' colours slide through on a slant
  words: {
    type: 'curtain',
    ms: T,
    rot: -24,
    shapes: range(7).map((i) => ({
      x: -900,
      y: -900 + i * 520,
      w: 2900,
      h: 524,
      r: 262,
      bg: [grad('#2e7bff', '#4b55ff', 90), grad('#7a3bff', '#c23bff', 90), grad('#19c8ff', '#0fa3c9', 90), grad('#ff3d8b', '#7a3bff', 90)][i % 4],
      from: 'translateX(-3000px)',
      to: 'translateX(3000px)',
      d: i * 26,
    })),
  },

  // round the dial like the hand of the clock
  peak: { type: 'clip', ms: 820, sweep: { cx: 540, cy: 889 } },

  // the days of the year fill the screen square by square, then fall away
  share: {
    type: 'curtain',
    ms: 820,
    shapes: range(6 * 11).map((n) => {
      const col = n % 6;
      const row = Math.floor(n / 6);
      return {
        x: col * 180 - 1,
        y: row * 180 - 30,
        w: 182,
        h: 182,
        r: 24,
        bg: ['#0e4429', '#006d32', '#26a641', '#39d353'][(col * 7 + row * 3) % 4],
        from: 'scale(0)',
        to: 'scale(0)',
        d: (col + row) * 11,
      };
    }),
  },

  // the arcs rise from below and carry the closing in
  outro: {
    type: 'curtain',
    ms: T,
    shapes: [3400, 2900, 2400, 1900].map((size, i) => ({
      x: 540 - size / 2,
      y: 1920 - size / 2 - 200 + i * 110,
      w: size,
      h: size,
      r: size / 2,
      bg: ['#0b2c8f', '#1f3dff', '#2e7bff', '#9fbeff'][i],
      from: 'translateY(2600px)',
      to: 'translateY(-3600px)',
      d: i * 40,
    })),
  },

  // the screen to keep: it comes up from the bottom edge
  final: { type: 'clip', ms: 640, from: 'inset(100% 0px 0px 0px)', to: 'inset(0% 0px 0px 0px)' },
};

/** The reveal a story opens with; a story without one of its own fades in. */
export function revealOf(key) {
  return REVEALS[key] ?? REVEALS.final;
}

// The X frames' reveals (1920x1080): the same echoes on the wide frame, each
// opening from where its piece sits there (the white tiles, the network's
// centre, the dial's), the curtains spread across the frame's width.
const XW = 1920;
const XH = 1080;
const wide = { W: XW, H: XH, travel: 1500 };
const wideBands = { W: XW, H: XH, travel: 2300 };

export const REVEALS_X = {
  cover: { type: 'clip', ms: 760, from: 'inset(40px 1184px 180px 216px round 44px)', to: 'inset(0px 0px 0px 0px round 0px)' },
  tokens: { ...REVEALS.tokens, shapes: columns([grad('#ffc24a', '#ff3d8b'), grad('#c9ccff', '#4b55ff'), grad('#e7eaf2', '#7c8496'), grad('#b8f6ff', '#19b8d8'), grad('#e2ccff', '#7a3bff')], wide) },
  spent: { ...REVEALS.spent, shapes: bands([grad('#ff6a1f', '#7a3414', 90), grad('#4b55ff', '#1f2a9a', 90), grad('#9aa1b2', '#3a3f4b', 90), grad('#19c8ff', '#0f6f7a', 90), grad('#b79cff', '#4a2a9a', 90)], wideBands) },
  'top-agent': { type: 'clip', ms: 700, from: 'inset(40px 1143px 180px 216px round 44px)', to: 'inset(0px 0px 0px 0px round 0px)' },
  rivalry: {
    type: 'curtain',
    ms: T,
    shapes: [
      { x: -1, y: 0, w: XW / 2 + 2, h: XH, r: 0, bg: grad('#ff6a1f', '#5e2814'), from: `translateX(${-XW / 2 - 20}px)`, to: `translateY(${-XH - 40}px)`, d: 0 },
      { x: XW / 2 - 1, y: 0, w: XW / 2 + 2, h: XH, r: 0, bg: grad('#4b55ff', '#0b2c8f'), from: `translateX(${XW / 2 + 20}px)`, to: `translateY(${XH + 40}px)`, d: 0 },
    ],
  },
  network: { type: 'clip', ms: 760, from: 'circle(0px at 496px 494px)', to: 'circle(2200px at 496px 494px)', rings: { cx: 496, cy: 494, colors: ['#e2ccff', '#7a3bff', '#2e7bff', '#19c8ff'] } },
  eras: { ...REVEALS.eras, shapes: columns([...range(4).map(() => grad('#f3f3f6', '#7c8496')), ...range(8).map(() => grad('#ffc24a', '#ff6a1f'))], { stagger: 14, ...wide }) },
  agentmash: {
    type: 'curtain',
    ms: T,
    shapes: [
      { x: -40, y: -1, w: XW + 80, h: XH / 2 + 2, r: 0, bg: grad('#ffc24a', '#ff6a1f', 90), from: `translateX(${-XW - 120}px)`, to: `translateX(${XW + 120}px)`, d: 0 },
      { x: -40, y: XH / 2 - 1, w: XW + 80, h: XH / 2 + 2, r: 0, bg: grad('#2e7bff', '#c9ccff', 90), from: `translateX(${XW + 120}px)`, to: `translateX(${-XW - 120}px)`, d: 30 },
    ],
  },
  words: { ...REVEALS.words, shapes: REVEALS.words.shapes.map((s) => ({ ...s, x: s.x - 420, w: s.w + 840, from: 'translateX(-3800px)', to: 'translateX(3800px)' })) },
  peak: { type: 'clip', ms: 820, sweep: { cx: 1423, cy: 470 } },
  // the days fill the wide frame square by square, 11 across, 6 down
  share: {
    type: 'curtain',
    ms: 820,
    shapes: range(11 * 6).map((n) => {
      const col = n % 11;
      const row = Math.floor(n / 11);
      return { x: col * 180 - 30, y: row * 180 - 1, w: 182, h: 182, r: 24, bg: ['#0e4429', '#006d32', '#26a641', '#39d353'][(col * 7 + row * 3) % 4], from: 'scale(0)', to: 'scale(0)', d: (col + row) * 9 };
    }),
  },
  outro: {
    type: 'curtain',
    ms: T,
    shapes: [3400, 2900, 2400, 1900].map((size, i) => ({ x: XW / 2 - size / 2, y: XH - size / 2 + 200 + i * 110, w: size, h: size, r: size / 2, bg: ['#0b2c8f', '#1f3dff', '#2e7bff', '#9fbeff'][i], from: 'translateY(2600px)', to: 'translateY(-3600px)', d: i * 40 })),
  },
  final: REVEALS.final,
};

/** An X frame's reveal; one without its own fades in from the bottom edge as the final screen does. */
export function revealOfX(key) {
  return REVEALS_X[key] ?? REVEALS_X.final;
}
