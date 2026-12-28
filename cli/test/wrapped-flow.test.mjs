// `npx agentmash wrapped` end to end, run as a person or a script would run
// it: without a terminal, with --yes, --sample, --json, a home with nothing
// in it and a bad flag. Plus the story's order and skip rules, the page it
// writes, and the safe merge of Claude Code's settings.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sampleData } from '../wrapped/sample.mjs';
import { glowKeys, renderGlowStory } from '../wrapped/glow/story.mjs';
import { buildPage } from '../wrapped/page.mjs';
import { readSettings, writeSettings } from '../wrapped/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'agentmash.mjs');
const FIXTURE_HOME = path.join(HERE, 'fixtures', 'wrapped', 'home');

function run(args, { home = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-home-')) } = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1', AGENTMASH_HOME: path.join(home, '.agentmash'), AGENTMASH_TELEMETRY: '0' };
  for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME']) delete env[k];
  const r = spawnSync(process.execPath, [BIN, 'wrapped', ...args], { env, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000 });
  return { code: r.status, out: r.stdout, err: r.stderr, home };
}

const noTrace = (text) => assert.ok(!/\n\s+at |Error:/.test(text), `no stack trace in:\n${text}`);

test('without a terminal and without --yes: one line on how to run it, exit 0', () => {
  const r = run([]);
  assert.equal(r.code, 0);
  assert.equal(r.out.trim().split('\n').length, 1);
  assert.match(r.out, /npx agentmash wrapped --yes/);
});

test('--sample writes one self-contained story and its data, and opens nothing with --no-open', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-out-'));
  try {
    const r = run(['--sample', '--yes', '--no-open', '--out', out]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /Your story is ready/);
    const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    const data = JSON.parse(fs.readFileSync(path.join(out, 'data.json'), 'utf8'));
    assert.equal(data.meta.sample, true);
    // offline: nothing is fetched from anywhere, the fonts are inlined
    assert.ok(!/<(script|link|img)[^>]+(src|href)="https?:/i.test(html), 'no remote script, stylesheet or image');
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    assert.ok(!/@import|url\(\s*['"]?https?:/i.test(css), 'the stylesheet loads nothing remote');
    assert.match(html, /@font-face\{font-family:'Manrope'[^}]*data:font\/woff2;base64,/);
    assert.equal((html.match(/<template data-slide /g) ?? []).length, glowKeys(sampleData()).length);
    assert.match(html, /<script type="application\/json" id="art">\{"[a-z-]+":"data:image\/svg\+xml;base64,/);
    assert.match(html, /<template data-final data-reveal="/);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('--json reads the agents it finds and prints the data, and writes no story', () => {
  const r = run(['--yes', '--json', '--since', '2026-01-01'], { home: FIXTURE_HOME });
  assert.equal(r.code, 0, r.err);
  const data = JSON.parse(r.out);
  assert.deepEqual(data.agents.map((a) => a.id).sort(), ['claude-code', 'codex', 'gemini']);
  assert.equal(data.agents.find((a) => a.id === 'codex').tokens, 45300);
  assert.match(r.err, /Found on this machine/);
  assert.match(r.err, /Read your Claude Code stats\? Y\/n yes/);
  assert.ok(!fs.existsSync(path.join(FIXTURE_HOME, '.agentmash')), 'nothing written into the home');
});

test('a machine with no agent history: one friendly sentence, exit 0', () => {
  const r = run(['--yes', '--no-open']);
  assert.equal(r.code, 0);
  assert.match(r.out, /No coding agent has left any history on this machine yet/);
  noTrace(r.out + r.err);
});

test('a bad flag or date is one sentence and exit 1, never a stack trace', () => {
  const bad = run(['--yes', '--colour']);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /unknown option for wrapped: --colour/);
  noTrace(bad.out + bad.err);
  const date = run(['--yes', '--since', 'last week']);
  assert.equal(date.code, 1);
  assert.match(date.err, /--since takes a date like 2026-03-01/);
  const later = run(['--yes', '--since', '2999-01-01']);
  assert.equal(later.code, 1);
  assert.match(later.out, /after today/);
  noTrace(later.out + later.err);
});

test('--words and --no-words are in both usages, and --yes takes the words question at its default, no', () => {
  const help = run(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.out, /\[--words \| --no-words\]/);
  const usage = spawnSync(process.execPath, [BIN, '--help'], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' });
  assert.match(usage.stdout, /npx agentmash wrapped[\s\S]*--words \/ --no-words: count your prompts' words, or don't/);
  const r = run(['--yes', '--json', '--since', '2026-01-01'], { home: FIXTURE_HOME });
  assert.equal(r.code, 0, r.err);
  // asked once, after the agents' questions and before the counting
  assert.match(r.err, /Read your Gemini CLI stats\? Y\/n yes\n {2}count the words you typed to your agents\? .* \[y\/N\] no\n\n {2}Counting/);
  const data = JSON.parse(r.out);
  assert.equal(data.words, null);
  assert.equal(data.agentmash, null, 'signed out: no numbers');
});

test('wrapped team is reserved and says so', () => {
  const r = run(['team']);
  assert.equal(r.code, 0);
  assert.match(r.out, /Team Wrapped is on its way/);
});

test('the story page draws the progress bars over every story, one segment per story', () => {
  const d = sampleData();
  const slides = renderGlowStory(d);
  for (const st of slides) assert.ok(st.html.length > 200, st.key);
  const html = buildPage(d, slides);
  assert.match(html, /<main class="box"[^>]*><div class="bars" aria-hidden="true"><\/div><div class="face"><div class="stage"><\/div><\/div><div class="face" hidden><div class="stage"><\/div><\/div><div class="rv" aria-hidden="true"><\/div><button type="button" class="kp" data-keep[^>]*>save /);
  // every story carries its own reveal
  assert.equal((html.match(/<template data-slide [^>]*data-reveal="\{&quot;type&quot;:&quot;(curtain|clip)&quot;/g) ?? []).length, slides.length);
  assert.match(html, /function drawBars\(\)/);
});

test('the final screen makes the stories one video, in the page, where the browser can encode it', () => {
  const d = sampleData();
  const html = buildPage(d, renderGlowStory(d));
  assert.match(html, /<button type="button" class="fin-do fin-half" data-do="video"[^>]*><span class="fin-txt"><span class="fin-sm" data-label>download<\/span><span>the video<\/span>/);
  assert.match(html, /data-do="all"[^>]*><span class="fin-txt"><span class="fin-sm" data-label>download<\/span><span>all stories<\/span>/);
  // the muxer and the video maker are inlined: the page works from file:// with no network
  assert.match(html, /var Mp4Muxer=/);
  assert.match(html, /var wrappedVideo = \(function/);
  assert.ok(fs.existsSync(new URL('../wrapped/vendor/mp4-muxer.LICENSE', import.meta.url)), 'the muxer ships with its licence');
  // every inline script parses
  for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new vm.Script(code));
});

test('every story has a save button: post it on x, or save it for x or instagram, with the story held; the final screen posts the card', () => {
  const d = sampleData();
  const html = buildPage(d, renderGlowStory(d));
  // the button and its sheet sit in the story box, the sheet hidden until the button is pressed
  assert.match(html, /<div class="sheet" data-sheet role="dialog" aria-modal="true"[^>]* hidden>/);
  for (const what of ['post', 'x', 'insta', 'close']) assert.match(html, new RegExp(`data-keep-do="${what}"`), what);
  assert.match(html, /<button type="button" class="fin-post" data-do="post"[^>]*><span data-label>post your card on x<\/span><svg/);
  // the story holds while the sheet is open, and a press on the sheet never moves the story on
  assert.match(html, /function openSheet\(\) \{[\s\S]*?pause\(\);/);
  assert.match(html, /function closeSheet\(\) \{[\s\S]*?resume\(\);/);
  assert.match(html, /e\.target\.closest\('button, a, \[data-action\], \[data-sheet\]'\)/);
  // a phone shares the picture to the X app; elsewhere it is saved and X's composer opens with the words
  assert.match(html, /navigator\.share\(\{ files: \[new File/);
  assert.match(html, /'https:\/\/x\.com\/intent\/post\?text=' \+ encodeURIComponent\(POST_TEXT\) \+ '&url=' \+ encodeURIComponent\(POST_URL\)/);
  assert.match(html, /var POST_URL = 'https:\/\/agentmash\.dev\/wrapped';/);
  // pictures are drawn one at a time, through the one offstage holder
  assert.match(html, /var run = drawing\.then\(/);
});

test('the final screen saves for instagram (9:16, the default) or x (16:9), the stories and the video alike', () => {
  const d = sampleData();
  const html = buildPage(d, renderGlowStory(d));
  assert.match(html, /<div class="fin-fmt" role="group"[^>]*><button type="button" class="on" data-format="insta" aria-pressed="true">instagram <span class="ratio">9:16<\/span><\/button><button type="button" data-format="x" aria-pressed="false">x <span class="ratio">16:9<\/span><\/button><\/div>/);
  // every story has its X post, its own 1920x1080 layout with its own wide reveal, in the same order
  const stories = [...html.matchAll(/<template data-slide data-key="([^"]+)"/g)].map((m) => m[1]);
  const posts = [...html.matchAll(/<template data-slide-x data-key="([^"]+)" data-w="1920" data-h="1080"[^>]*data-reveal="\{&quot;type&quot;:&quot;(curtain|clip)&quot;[^>]*><div class="g-story g-x"/g)].map((m) => m[1]);
  assert.deepEqual(posts, stories);
  // the X downloads and the X video draw the posts, at their size
  assert.match(html, /function forFormat\(slide, format\)/);
  assert.match(html, /var list = x \? slidesX : slides;/);
  assert.match(html, /W = o\.width \|\| 1080;\s+H = o\.height \|\| 1920;/);
  // X files say so in their names, so both sets can sit in one folder
  assert.match(html, /\(\(format \|\| FORMAT\) === 'x' \? '-x' : ''\) \+ '\.png'/);
  assert.match(html, /\(FORMAT === 'x' \? '-x' : ''\) \+ '\.mp4'/);
});

test('the page escapes data that could close a script', () => {
  const d = sampleData();
  d.meta.user = '</script><script>alert(1)</script>';
  const html = buildPage(d, renderGlowStory(d));
  assert.ok(!html.includes('</script><script>alert(1)'), 'the data cannot end the script it sits in');
});

test("claude code's settings: cleanupPeriodDays merges in and every other key stays", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-settings-'));
  try {
    const file = path.join(dir, 'settings.json');
    assert.deepEqual(readSettings(file), {}, 'no file is an empty object');
    fs.writeFileSync(file, JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [] }] }, cleanupPeriodDays: 30 }));
    const current = readSettings(file);
    writeSettings(file, { ...current, cleanupPeriodDays: 400 });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { model: 'opus', hooks: { Stop: [{ hooks: [] }] }, cleanupPeriodDays: 400 });
    assert.deepEqual(fs.readdirSync(dir), ['settings.json'], 'no temp file left behind');
    fs.writeFileSync(file, '{ "model": "opus", // a comment\n}');
    assert.equal(readSettings(file), null, 'a file that is not plain JSON is never rewritten');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
