// The one place the agentmash terminal look is defined: the launcher, `watch`,
// every `agentmash codex` screen and the screens other harnesses' plugins draw
// read their colours from here, and the plugin build takes each package's brand
// colour from `blue`, so a change of the brand blue is one line and no screen
// or package drifts from another. docs/codex/visuals.md is the look it follows.
//
// No dependency, like the rest of the CLI: a person runs this through `npx`,
// and every package we would add is a download between them and the wordmark.

/** Brand tokens. `blue` and `blueLight` are the site's --am-blue and the light end of its band gradient (landing/src/site/light/tokens.css). */
export const TOKENS = {
  blue: [0x2e, 0x7b, 0xff],
  blueLight: [0x5c, 0x9e, 0xff],
  white: [0xff, 0xff, 0xff],
  // secondary text and timestamps: readable on a dark background from the back of a room, and clearly behind white
  muted: [0x8b, 0x93, 0xa1],
  // used rarely and only for real states: a collision is warn, a blocked edit is danger
  ok: [0x3f, 0xb9, 0x50],
  warn: [0xf5, 0xa5, 0x24],
  danger: [0xf0, 0x44, 0x38],
};

/**
 * How many colours we may write: 0 (none), 16, 256 or 16777216.
 *
 * NO_COLOR wins over everything, as no-color.org asks. FORCE_COLOR comes next
 * so a recording tool (VHS, freeze) that is not a TTY can still ask for colour.
 * Without either, a stream that is not a TTY gets plain text: a pipe or a log
 * file must never carry escape codes.
 */
export function colorDepth(stream = process.stdout, env = process.env) {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return 0;
  const force = env.FORCE_COLOR;
  if (force !== undefined) {
    if (force === '0' || force === 'false') return 0;
    if (force === '3') return 16777216;
    if (force === '2') return 256;
    if (force === '1' || force === 'true' || force === '') return detected(env, 16);
  }
  if (!stream || !stream.isTTY) return 0;
  if (env.TERM === 'dumb') return 0;
  return detected(env, 16);
}

function detected(env, least) {
  if (/^(truecolor|24bit)$/i.test(env.COLORTERM ?? '')) return 16777216;
  // these set no COLORTERM in some versions and do draw 24-bit colour
  if (/^(iTerm\.app|ghostty|WarpTerminal|vscode)$/i.test(env.TERM_PROGRAM ?? '')) return 16777216;
  if (/-256(color)?$/i.test(env.TERM ?? '')) return 256;
  return least;
}

/** The 6x6x6 cube or the grey ramp of the 256-colour palette, whichever is nearer. */
function to256([r, g, b]) {
  const cube = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.round((v - 35) / 40)));
  const level = (i) => (i === 0 ? 0 : 55 + i * 40);
  const [cr, cg, cb] = [cube(r), cube(g), cube(b)];
  const grey = Math.max(0, Math.min(23, Math.round(((r + g + b) / 3 - 8) / 10)));
  const greyLevel = 8 + grey * 10;
  const dist = (x, y, z) => (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
  return dist(greyLevel, greyLevel, greyLevel) < dist(level(cr), level(cg), level(cb)) ? 232 + grey : 16 + 36 * cr + 6 * cg + cb;
}

/** One of the 16 colours: enough to keep blue blue and grey grey. */
function to16([r, g, b]) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 40) return max > 200 ? 97 : max > 110 ? 37 : 90;
  const bit = (v) => (v > max * 0.6 ? 1 : 0);
  const code = bit(r) | (bit(g) << 1) | (bit(b) << 2);
  return (max > 180 ? 90 : 30) + code;
}

/** The escape sequence that sets the foreground to `rgb` at this depth, or '' when there is no colour. */
export function fg(rgb, depth) {
  if (!depth) return '';
  if (depth >= 16777216) return `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
  if (depth >= 256) return `\x1b[38;5;${to256(rgb)}m`;
  return `\x1b[${to16(rgb)}m`;
}

export const RESET = '\x1b[0m';

/**
 * Painters for one stream: `t.blue('text')`, `t.muted(...)`, `t.bold(...)`.
 * With no colour every painter returns its text unchanged, so callers never
 * branch on depth themselves.
 */
export function theme(stream = process.stdout, env = process.env) {
  const depth = colorDepth(stream, env);
  const paint = (rgb) => (s) => (depth ? `${fg(rgb, depth)}${s}${RESET}` : String(s));
  const t = { depth };
  for (const [name, rgb] of Object.entries(TOKENS)) t[name] = paint(rgb);
  t.bold = (s) => (depth ? `\x1b[1m${s}\x1b[22m` : String(s));
  // the one rule the look allows between big sections: thin, dim, never a frame
  t.rule = (width) => t.muted('─'.repeat(Math.max(0, width)));
  return t;
}

/** A colour `at` (0..1) along stops, linear between neighbours. */
export function mix(stops, at) {
  const x = Math.max(0, Math.min(1, at)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  return stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
}

/** The wordmark's gradient: white to blueLight to blue, left to right. */
export const GRADIENT = [TOKENS.white, TOKENS.blueLight, TOKENS.blue];

/**
 * Status dots beside a name. They carry information (the look bans decoration,
 * not these): filled for someone working or online, hollow for idle or away.
 */
export function dot(status, t) {
  if (status === 'working') return t.blue('●');
  if (status === 'online') return t.ok('●');
  if (status === 'idle') return t.muted('●');
  return t.muted('○');
}
