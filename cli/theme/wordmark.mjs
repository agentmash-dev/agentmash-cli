// The agentmash wordmark: AGENTMASH in solid block capitals, two colours, with
// "multiplayer ai" in ordinary text under its right edge; a compact line for
// narrow terminals, and plain text when there is no colour.
//
// The letters are a five by five pixel face kept here as text, one terminal
// cell per pixel: a font fetched at run time would put the network between a
// person and the first thing they see, and a figlet dependency would be the
// CLI's first. Solid cells only, no shadow strokes: the mark is the one drawing
// on the screen and it reads from the back of a room.

import { GRADIENT, RESET, TOKENS, fg, mix } from './theme.mjs';

const GLYPHS = {
  A: ['█████', '█   █', '█████', '█   █', '█   █'],
  G: ['█████', '█    ', '█  ██', '█   █', '█████'],
  E: ['█████', '█    ', '████ ', '█    ', '█████'],
  N: ['█   █', '██  █', '█ █ █', '█  ██', '█   █'],
  T: ['█████', '  █  ', '  █  ', '  █  ', '  █  '],
  M: ['█   █', '██ ██', '█ █ █', '█   █', '█   █'],
  S: ['█████', '█    ', '█████', '    █', '█████'],
  H: ['█   █', '█   █', '█████', '█   █', '█   █'],
};

const WORD = 'agentmash';
const LETTERS = [...WORD.toUpperCase()];
// two cells between letters: one cell lets the uprights of N and T, or H and the edge of S, run together
const GAP = '  ';

/** The five rows of the big wordmark, uncoloured. */
export const ROWS = Array.from({ length: 5 }, (_, row) => LETTERS.map((ch) => GLYPHS[ch][row]).join(GAP));

/** Columns the big wordmark needs. */
export const WIDTH = ROWS[0].length;

/** The column where MASH begins: the mark is one word in two colours, split where the name is. */
const SPLIT = 5 * (5 + GAP.length);

/** The line under the mark. */
export const TAGLINE = 'multiplayer ai';

// two columns of margin on the left, as every agentmash screen has
const MARGIN = '  ';

/** True when the big wordmark fits a terminal this wide. */
export function fitsBig(columns) {
  return columns >= WIDTH;
}

/** The left margin at this width: a terminal with no room for it loses the margin sooner than the letters. */
const marginAt = (columns) => (columns >= WIDTH + MARGIN.length * 2 ? MARGIN : '');

/**
 * One row painted, lit up to `lit` (0..1 of the width) and muted past it.
 * `lit` below 1 is a frame of the intro sweep; 1 is the finished mark.
 * `colour(i, n)` gives the colour of cell i of n.
 *
 * Colour changes only where it has to: a run of same-coloured cells gets one
 * escape, which keeps a frame small enough to write without tearing.
 */
function paintRow(text, depth, lit, colour) {
  if (!depth) return text;
  const cells = [...text];
  const edge = lit * cells.length;
  let out = '';
  let last = '';
  cells.forEach((ch, i) => {
    if (ch === ' ') {
      out += ch;
      return;
    }
    const code = fg(i < edge ? colour(i, cells.length) : TOKENS.muted, depth);
    if (code !== last) {
      out += code;
      last = code;
    }
    out += ch;
  });
  return out + RESET;
}

// AGENT in the brand blue and MASH in white: flat colour, as the letters are flat
const twoTone = (i) => (i < SPLIT ? TOKENS.blue : TOKENS.white);
const gradient = (i, n) => mix(GRADIENT, i / (n - 1));

/**
 * The wordmark as lines, sized to the terminal: the block capitals with the
 * tagline under their right edge when they fit, else one bold line with the
 * tagline beside it. With no colour the block letters still draw (they are text).
 */
export function wordmark({ columns = 80, depth = 0, lit = 1 } = {}) {
  if (fitsBig(columns)) {
    const margin = marginAt(columns);
    const tag = margin + ' '.repeat(WIDTH - TAGLINE.length) + (depth ? `${fg(lit >= 1 ? TOKENS.white : TOKENS.muted, depth)}${TAGLINE}${RESET}` : TAGLINE);
    return [...ROWS.map((row) => margin + paintRow(row, depth, lit, twoTone)), tag];
  }
  const compact = paintRow(WORD, depth, lit, gradient);
  const tag = depth ? `${fg(TOKENS.muted, depth)}${TAGLINE}${RESET}` : TAGLINE;
  return [`${MARGIN}${depth ? `\x1b[1m${compact}` : compact}  ${tag}`];
}

/** The compact one-line mark, for the top of `watch` and of every `agentmash codex` screen. */
export function compactMark(depth) {
  const text = paintRow(WORD, depth, 1, gradient);
  return depth ? `\x1b[1m${text}` : text;
}

/**
 * Plays the intro: colour sweeps across the wordmark in about 600 ms.
 * Resolves early when a key is pressed. The caller decides whether to animate
 * at all (never off a TTY or in CI); this only draws.
 *
 * The frames redraw in place by moving the cursor up, so nothing scrolls and
 * the finished mark is left where an unanimated one would be.
 */
export async function playSweep(stream, { columns, depth, durationMs = 600, stdin = process.stdin } = {}) {
  const frames = 18;
  const lines = wordmark({ columns, depth, lit: 0 });
  let skipped = false;
  const onKey = () => {
    skipped = true;
  };
  const raw = stdin.isTTY && typeof stdin.setRawMode === 'function';
  if (raw) {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.once('data', onKey);
  }
  stream.write('\x1b[?25l' + lines.join('\n') + '\n');
  try {
    for (let f = 1; f <= frames && !skipped; f++) {
      await new Promise((r) => setTimeout(r, durationMs / frames));
      // ease out: fast at the start, settling at the end, so the eye lands on the last letters
      const lit = 1 - (1 - f / frames) ** 2;
      stream.write(`\x1b[${lines.length}A` + wordmark({ columns, depth, lit }).map((l) => `\r${l}\x1b[K`).join('\n') + '\n');
    }
    stream.write(`\x1b[${lines.length}A` + wordmark({ columns, depth, lit: 1 }).map((l) => `\r${l}\x1b[K`).join('\n') + '\n');
  } finally {
    stream.write('\x1b[?25h');
    if (raw) {
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
    }
  }
}
