// The terminal look of `agentmash codex`: when colour is written, and what the
// wordmark draws at each terminal width.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colorDepth, fg, mix, theme, GRADIENT, TOKENS } from '../theme/theme.mjs';
import { ROWS, TAGLINE, WIDTH, compactMark, fitsBig, wordmark } from '../theme/wordmark.mjs';

const tty = { isTTY: true };
const pipe = { isTTY: false };
const ESC = /\x1b\[/;

test('a pipe gets no colour, and NO_COLOR wins over FORCE_COLOR', () => {
  assert.equal(colorDepth(pipe, { COLORTERM: 'truecolor' }), 0);
  assert.equal(colorDepth(tty, { NO_COLOR: '1', FORCE_COLOR: '3', COLORTERM: 'truecolor' }), 0);
  assert.equal(colorDepth(tty, { TERM: 'dumb' }), 0);
});

test('depth follows the terminal: truecolor, then 256, then 16', () => {
  assert.equal(colorDepth(tty, { COLORTERM: 'truecolor' }), 16777216);
  assert.equal(colorDepth(tty, { TERM_PROGRAM: 'ghostty' }), 16777216);
  assert.equal(colorDepth(tty, { TERM: 'xterm-256color' }), 256);
  assert.equal(colorDepth(tty, { TERM: 'xterm' }), 16);
});

test('FORCE_COLOR gives a recorder colour off a TTY', () => {
  assert.equal(colorDepth(pipe, { FORCE_COLOR: '3' }), 16777216);
  assert.equal(colorDepth(pipe, { FORCE_COLOR: '2' }), 256);
  assert.equal(colorDepth(pipe, { FORCE_COLOR: '0', COLORTERM: 'truecolor' }), 0);
});

test('the brand blue stays blue at every depth', () => {
  assert.equal(fg(TOKENS.blue, 16777216), '\x1b[38;2;46;123;255m');
  assert.match(fg(TOKENS.blue, 256), /^\x1b\[38;5;\d+m$/);
  assert.equal(fg(TOKENS.blue, 16), '\x1b[94m');
  assert.equal(fg(TOKENS.blue, 0), '');
});

test('painters leave text alone when there is no colour', () => {
  const t = theme(pipe, {});
  assert.equal(t.blue('x') + t.muted('y') + t.bold('z'), 'xyz');
});

test('the gradient runs from white through the light blue to the brand blue', () => {
  assert.deepEqual(mix(GRADIENT, 0), TOKENS.white);
  assert.deepEqual(mix(GRADIENT, 0.5), TOKENS.blueLight);
  assert.deepEqual(mix(GRADIENT, 1), TOKENS.blue);
});

test('the block wordmark is five even rows of capitals and fits an 80-column terminal with its margins', () => {
  assert.equal(ROWS.length, 5);
  for (const row of ROWS) assert.equal([...row].length, WIDTH);
  assert.ok(WIDTH + 4 <= 80);
  assert.ok(fitsBig(80));
  assert.ok(!fitsBig(WIDTH - 1));
  assert.ok(wordmark({ columns: WIDTH, depth: 0 })[0].startsWith('█'), 'with no room to spare the letters start at the edge');
  assert.ok(wordmark({ columns: 80, depth: 0 })[0].startsWith('  █'));
});

test('the tagline sits under the right edge of the letters, in ordinary text', () => {
  const lines = wordmark({ columns: 100, depth: 0 });
  assert.equal(lines.length, 6);
  assert.ok(lines[5].endsWith(TAGLINE));
  assert.equal(lines[5].length, lines[0].length);
});

test('a narrow terminal gets the one-line mark, and plain output carries no escape codes', () => {
  assert.deepEqual(wordmark({ columns: 50, depth: 0 }), ['  agentmash  multiplayer ai']);
  assert.doesNotMatch(wordmark({ columns: 120, depth: 0 }).join('\n'), ESC);
  assert.equal(compactMark(0), 'agentmash');
});

test('a coloured row is the brand blue for AGENT, white for MASH, and resets', () => {
  const row = wordmark({ columns: 120, depth: 16777216 })[2];
  assert.ok(row.indexOf('\x1b[38;2;46;123;255m') < row.indexOf('\x1b[38;2;255;255;255m'));
  assert.ok(row.indexOf('\x1b[38;2;46;123;255m') >= 0);
  assert.ok(row.endsWith('\x1b[0m'));
});

test('an unlit frame of the sweep is all muted', () => {
  const lines = wordmark({ columns: 120, depth: 16777216, lit: 0 });
  for (const row of lines) {
    assert.ok(row.includes(fg(TOKENS.muted, 16777216)));
    assert.ok(!row.includes('\x1b[38;2;255;255;255m'));
  }
});

// The theme moved to cli/theme/ so every harness's screens share it; the old
// paths stay as re-exports for anything that imports them from the package.
test('the old codex/ paths give the same theme and wordmark as cli/theme/', async () => {
  const [oldTheme, newTheme, oldMark, newMark] = await Promise.all(
    ['../codex/theme.mjs', '../theme/theme.mjs', '../codex/wordmark.mjs', '../theme/wordmark.mjs'].map((p) => import(p))
  );
  assert.deepEqual(Object.keys(oldTheme).sort(), Object.keys(newTheme).sort());
  assert.equal(oldTheme.theme, newTheme.theme);
  assert.equal(oldMark.wordmark, newMark.wordmark);
  assert.deepEqual(Object.keys(oldMark).sort(), Object.keys(newMark).sort());
});
