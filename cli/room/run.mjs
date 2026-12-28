// `agentmash room`: the loop. Reads the room every second and a half, folds
// each reading into the state, and redraws four times a second so a claim's
// ring and a notification's edge move smoothly. Only the lines that changed
// are written, which is what keeps a full-screen window from flickering.
//
// No TUI library, like the rest of the CLI: everything goes through `npx`,
// and a dependency is a download between the person and their room.

import { colorDepth } from '../theme/theme.mjs';
import { frame } from './draw.mjs';
import { fold, initial } from './model.mjs';

const POLL_MS = 1500;
const DRAW_MS = 250;

/** Writes only the lines that changed since the last frame, each cleared to its end. */
function paint(stream, lines, last) {
  let buf = '';
  lines.forEach((line, i) => {
    if (last[i] !== line.painted) buf += `\x1b[${i + 1};1H${line.painted}\x1b[K`;
  });
  if (buf) stream.write(buf);
  return lines.map((l) => l.painted);
}

/**
 * Runs the window until q or Ctrl-C. `read()` gives one reading; `hold()`,
 * when given, says how long until the next one (the demo's pace). A reading
 * that fails keeps the last picture: the next one is a moment away.
 */
export async function run({ read, hold = () => POLL_MS, stream = process.stdout, stdin = process.stdin, env = process.env, cabinet = 'https://agentmash.dev/app', open = null, keys = [], once = false, clock = () => Date.now() }) {
  const depth = colorDepth(stream, env);
  let state = initial(clock());
  let read1 = false;
  let last = [];
  const size = () => ({ columns: stream.columns || 110, rows: stream.rows || 32 });
  const draw = () => {
    if (!read1) return;
    // q and o, and whatever the caller adds: a key, what it says, and what it does
    const shown = [['q', 'close'], ['o', cabinet.replace(/^https?:\/\//, '')], ...keys.map((k) => [k.key, k.said()])];
    const lines = frame(state, { ...size(), depth, now: clock(), cabinet, keys: shown });
    if (!stream.isTTY) {
      // piped: one plain frame, no cursor movement
      stream.write(lines.map((l) => l.plain).join('\n').trimEnd() + '\n');
      return;
    }
    last = paint(stream, lines, last);
  };
  const tick = async () => {
    try {
      state = fold(state, await read(), clock());
      read1 = true;
    } catch {
      // the next reading is a moment away
    }
  };

  if (once || !stream.isTTY) {
    await tick();
    if (read1) draw();
    else stream.write('  We could not reach the agentmash server, so there is nothing to show yet.\n');
    return;
  }

  stream.write('\x1b[?1049h\x1b[?25l\x1b[2J');
  let done;
  const stopped = new Promise((resolve) => (done = resolve));
  const onResize = () => {
    last = [];
    stream.write('\x1b[2J');
    draw();
  };
  stream.on('resize', onResize);
  if (stdin.isTTY) {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', (key) => {
      if (key[0] === 3 || key[0] === 0x71) done();
      else if (key[0] === 0x6f && open) open(cabinet);
      else {
        const extra = keys.find((k) => k.key.charCodeAt(0) === key[0]);
        if (extra) {
          extra.press();
          draw();
        }
      }
    });
  }
  process.once('SIGINT', done);
  process.once('SIGTERM', done);
  // the person closed the terminal's window
  process.once('SIGHUP', done);

  let stop = false;
  const poll = async () => {
    while (!stop) {
      await tick();
      draw();
      await new Promise((r) => setTimeout(r, hold()));
    }
  };
  poll();
  const redraw = setInterval(draw, DRAW_MS);
  await stopped;
  stop = true;
  clearInterval(redraw);
  stream.off('resize', onResize);
  if (stdin.isTTY) {
    stdin.setRawMode(false);
    stdin.pause();
  }
  stream.write('\x1b[?25h\x1b[?1049l');
}
