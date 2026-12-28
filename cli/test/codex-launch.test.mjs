// The screen `agentmash codex` draws above Codex, and how it finds Codex.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { COMMANDS, findCodex, intro, mayAnimate, names, statusSentence, wrap } from '../codex/launch.mjs';
import { tempDir } from './fixtures/tmp.mjs';

function sink(columns = 100) {
  const chunks = [];
  return { columns, isTTY: false, write: (s) => chunks.push(s), text: () => chunks.join('') };
}

test('Codex is found on PATH, and a named binary that is missing is not replaced by another', () => {
  const dir = tempDir('am-codex-');
  const bin = path.join(dir, 'codex');
  fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(findCodex({ PATH: `/nonexistent${path.delimiter}${dir}` }, 'linux'), bin);
  assert.equal(findCodex({ PATH: '/nonexistent' }, 'linux'), null);
  assert.equal(findCodex({ PATH: dir, AGENTMASH_CODEX_BIN: path.join(dir, 'missing') }, 'linux'), null);
  fs.rmSync(dir, { recursive: true });
});

test('names read as a sentence would say them', () => {
  assert.equal(names(['Alim']), 'Alim');
  assert.equal(names(['Alim', 'Dias']), 'Alim and Dias');
  assert.equal(names(['Alim', 'Dias', 'Aru']), 'Alim, Dias and Aru');
});

test('the status line is a full sentence for each state', () => {
  const v = { version: '1.2.3' };
  assert.equal(statusSentence({ ...v, space: 'acme-web', online: ['Alim', 'Dias'], agents: 3 }).join(''), 'agentmash 1.2.3. Space acme-web, Alim and Dias are online with 3 agents.');
  assert.equal(statusSentence({ ...v, space: 'acme-web', online: ['Alim'], agents: 1 }).join(''), 'agentmash 1.2.3. Space acme-web, Alim is online with 1 agent.');
  assert.equal(statusSentence({ ...v, space: 'acme-web' }).join(''), 'agentmash 1.2.3. Space acme-web, and nobody else is online right now.');
  assert.equal(statusSentence({ ...v, signedIn: false }).join(''), 'agentmash 1.2.3. This machine is not signed in yet.');
  assert.equal(statusSentence({ ...v, connected: false }).join(''), 'agentmash 1.2.3. This folder is not connected to a space yet.');
});

test('long sentences wrap inside the margin', () => {
  const sentence = 'Type $mash to see your team, $orchestrate to run a goal as a team, and $who with a path to see who touched a file.';
  for (const line of wrap(sentence, 60)) assert.ok(line.length <= 56, line);
  assert.equal(wrap(sentence, 60).join(' '), sentence);
});

test('every command is listed with what it does, and no line runs past a narrow terminal', async () => {
  const out = sink(64);
  await intro({ version: '1.2.3', stream: out, stdin: { isTTY: false }, env: {}, status: Promise.resolve(null) });
  for (const [name, does] of COMMANDS) {
    assert.match(name, /^\$[a-z-]+$/);
    assert.ok(out.text().includes(name));
    assert.ok(out.text().includes(does.split(' ')[0]));
  }
  for (const line of out.text().split('\n')) assert.ok(line.length <= 64, line);
});

test('nothing animates off a TTY, in CI, without colour, or when asked not to', () => {
  const tty = { isTTY: true };
  assert.equal(mayAnimate({ stream: tty, stdin: tty, env: {}, depth: 256 }), true);
  assert.equal(mayAnimate({ stream: tty, stdin: tty, env: { CI: '1' }, depth: 256 }), false);
  assert.equal(mayAnimate({ stream: { isTTY: false }, stdin: tty, env: {}, depth: 256 }), false);
  assert.equal(mayAnimate({ stream: tty, stdin: tty, env: {}, depth: 0 }), false);
  assert.equal(mayAnimate({ stream: tty, stdin: tty, env: {}, depth: 256, noAnim: true }), false);
});

test('a piped intro is plain text: no escape codes, no title, the facts as a sentence', async () => {
  const out = sink();
  await intro({ version: '1.2.3', stream: out, stdin: { isTTY: false }, env: {}, status: Promise.resolve({ space: 'acme-web', online: ['Alim'], agents: 1, signedIn: true, connected: true }) });
  assert.doesNotMatch(out.text(), /\x1b/);
  assert.match(out.text(), /agentmash 1\.2\.3\. Space acme-web, Alim is online with 1 agent\./);
  assert.match(out.text(), /\$mash/);
});

test('a status that fails or never answers leaves the version alone, and the intro still ends', async () => {
  for (const status of [Promise.reject(new Error('down')), new Promise(() => {})]) {
    const out = sink();
    const started = Date.now();
    await intro({ version: '1.2.3', stream: out, stdin: { isTTY: false }, env: {}, status });
    assert.ok(Date.now() - started < 1000);
    assert.match(out.text(), /agentmash 1\.2\.3\.\n/);
    assert.doesNotMatch(out.text(), /not connected|not signed in/);
  }
});
