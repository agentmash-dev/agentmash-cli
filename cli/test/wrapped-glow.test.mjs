// The glow stories (the "wrapped · glow grid" design): which stories a
// person's data keeps, and that every story draws from any data without a
// stray "undefined", an unescaped string or an image the page cannot attach.
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeWrapped } from '../wrapped/metrics.mjs';
import { sampleData } from '../wrapped/sample.mjs';
import { LOGO_FILES } from '../wrapped/logos.mjs';
import { GLOW_ORDER, GLOW_STORIES, glowKeys, renderGlowStory, renderGlowStoryX } from '../wrapped/glow/story.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ART = new Set(fs.readdirSync(path.join(HERE, '../wrapped/assets/glow')).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)));

const at = (y, mo, d, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const tok = (n) => ({ input: n, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 });
const ev = (agent, t, n, session = 's1', model = 'claude-opus-5-5') => ({ agent, t, session, model, tokens: tok(n) });
const run = (events, extra = {}) => computeWrapped({ events, startDay: '2026-01-01', endDay: '2026-12-05', now: at(2026, 12, 5), seed: 'test', ...extra });

/** One agent, a few days, nothing from agentmash, no words. */
const oneAgent = () => run([ev('claude-code', at(2026, 3, 2, 10), 1200), ev('claude-code', at(2026, 3, 2, 11), 800), ev('claude-code', at(2026, 3, 9, 2, 30), 3, 's2')]);

/** Two agents switching, months apart, signed in with collisions. */
const twoAgents = () =>
  run(
    [
      ev('codex', at(2026, 2, 3, 9), 50000, 'a', 'gpt-5.5'),
      ev('cursor', at(2026, 2, 3, 10), 20000, 'b', 'composer-2'),
      ev('codex', at(2026, 6, 10, 23), 2400000000, 'c', 'gpt-5.5'),
      ev('cursor', at(2026, 9, 1, 14), 900, 'd', 'composer-2'),
    ],
    { agentmash: { collisions: 4, chatMentions: 0 }, user: 'someone-with-a-long-github-login' }
  );

/** Every string a data field can carry, made hostile. */
function hostile() {
  const d = sampleData();
  d.words = { top: { word: '<script>x</script>', count: 3 }, phrases: [{ text: '"><img src=x onerror=alert(1)>', count: 2 }], prompts: 5 };
  d.meta.user = '<b>me</b>';
  d.models[0].name = 'Model <i>9</i>';
  return d;
}

test('the order is the design’s twelve, and every key has a module', () => {
  assert.deepEqual(GLOW_ORDER, ['cover', 'tokens', 'spent', 'top-agent', 'rivalry', 'network', 'eras', 'agentmash', 'words', 'peak', 'share', 'outro']);
  for (const key of GLOW_ORDER) {
    const mod = GLOW_STORIES[key];
    assert.ok(mod, key);
    assert.equal(mod.key, key);
    assert.equal(mod.w, 1080);
    assert.equal(mod.h, 1920);
    assert.equal(typeof mod.label, 'string');
    assert.equal(typeof mod.thin, 'function');
    assert.equal(typeof mod.render, 'function');
  }
});

test('the sample data keeps all twelve stories', () => {
  assert.deepEqual(glowKeys(sampleData()), GLOW_ORDER);
});

test('thin data leaves out what it cannot fill', () => {
  const one = glowKeys(oneAgent());
  for (const key of ['rivalry', 'network', 'words', 'agentmash']) assert.ok(!one.includes(key), `${key} with one agent`);
  for (const key of ['cover', 'tokens', 'spent', 'top-agent', 'peak', 'share', 'outro']) assert.ok(one.includes(key), `${key} with one agent`);
  const two = glowKeys(twoAgents());
  for (const key of ['rivalry', 'network', 'agentmash']) assert.ok(two.includes(key), `${key} with two agents`);
  assert.ok(!two.includes('words'));
  const quiet = sampleData();
  quiet.words = null;
  quiet.agentmash = null;
  quiet.subagents = { total: 0, types: [], crewTop: null };
  assert.ok(!glowKeys(quiet).includes('words'));
  assert.ok(!glowKeys(quiet).includes('agentmash'));
});

test('every story draws clean from the sample, thin and hostile data', () => {
  for (const [name, d] of [['sample', sampleData()], ['one agent', oneAgent()], ['two agents', twoAgents()], ['hostile', hostile()]]) {
    for (const s of renderGlowStory(d)) {
      const where = `${name}/${s.key}`;
      assert.equal(s.w, 1080, where);
      assert.equal(s.h, 1920, where);
      const text = s.html.replace(/<[^>]+>/g, ' ');
      assert.doesNotMatch(text, /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b|Infinity/, where);
      assert.doesNotMatch(s.html, /<script|<img src=x|<b>me<\/b>|<i>9<\/i>/i, `${where} escapes data`);
      for (const [, key] of s.html.matchAll(/data-logo="([^"]*)"/g)) assert.ok(LOGO_FILES[key], `${where}: logo ${key}`);
      for (const [, key] of s.html.matchAll(/data-art="([^"]*)"/g)) assert.ok(ART.has(key), `${where}: art ${key}`);
      assert.doesNotMatch(s.html, /figma\.com\/api\/mcp\/asset/, `${where}: no temporary Figma URL`);
    }
  }
});

test('every story has its X post, 1920x1080, drawn clean from the sample, thin and hostile data', () => {
  for (const key of GLOW_ORDER) assert.equal(typeof GLOW_STORIES[key].renderX, 'function', key);
  for (const [name, d] of [['sample', sampleData()], ['one agent', oneAgent()], ['two agents', twoAgents()], ['hostile', hostile()]]) {
    const posts = renderGlowStoryX(d);
    assert.deepEqual(posts.map((s) => s.key), glowKeys(d), `${name}: the same stories`);
    for (const s of posts) {
      const where = `${name}/x/${s.key}`;
      assert.equal(s.w, 1920, where);
      assert.equal(s.h, 1080, where);
      assert.match(s.html, /^<div class="g-story g-x" data-story="/, where);
      const text = s.html.replace(/<[^>]+>/g, ' ');
      assert.doesNotMatch(text, /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b|Infinity/, where);
      assert.doesNotMatch(s.html, /NaN|undefinedpx/, `${where}: every size is a number`);
      assert.doesNotMatch(s.html, /<script|<img src=x|<b>me<\/b>|<i>9<\/i>/i, `${where} escapes data`);
      for (const [, key] of s.html.matchAll(/data-logo="([^"]*)"/g)) assert.ok(LOGO_FILES[key], `${where}: logo ${key}`);
      for (const [, key] of s.html.matchAll(/data-art="([^"]*)"/g)) assert.ok(ART.has(key), `${where}: art ${key}`);
    }
  }
});

test('no number of the design’s sample is printed for other data', () => {
  const text = renderGlowStory(oneAgent())
    .map((s) => s.html.replace(/<[^>]+>/g, ' '))
    .join('\n');
  for (const v of ['48.2M', '29.4M', '1,204', ' 312 ', '9,384', '6,203', '1,206', 'please', 'Wednesday', '47 days', 'Fable']) {
    assert.ok(!text.includes(v), `"${v.trim()}" from the sample`);
  }
});
