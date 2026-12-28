// The share card's two personal touches: "top n%", an estimate from Claude
// Code's dollars a day against Anthropic's published spread (rank.mjs), and
// the signed-in person's GitHub picture (sources/avatar.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceOf, rankOf, shareAbove, topOf } from '../wrapped/rank.mjs';
import { normalizeModel } from '../wrapped/models.mjs';
import { githubAvatar, isAvatar } from '../wrapped/sources/avatar.mjs';
import { sampleData } from '../wrapped/sample.mjs';
import { render as renderShare, topPill } from '../wrapped/glow/share.mjs';

test('the curve keeps the published numbers: 10% above $30 a day, a mean near $13', () => {
  assert.ok(Math.abs(shareAbove(30) - 10) < 0.01);
  // the log-normal's mean is exp(mu + sigma^2 / 2): with sigma = z(0.90), $30 * exp(-z^2 / 2)
  const z = 1.2815515655446004;
  assert.ok(Math.abs(30 * Math.exp(-(z * z) / 2) - 13.2) < 0.1);
  assert.ok(Math.abs(shareAbove(30 * Math.exp(-(z * z))) - 50) < 0.01, 'the median');
  assert.equal(shareAbove(0), 100);
  assert.ok(shareAbove(100) < shareAbove(60) && shareAbove(60) < shareAbove(13));
});

test('list prices by display name, a dated id too; an unknown model has none', () => {
  assert.deepEqual(priceOf('Claude Opus 5.5'), [4, 5, 0.2, 20]);
  assert.deepEqual(priceOf(normalizeModel('claude-haiku-4-5-20251001', 'claude-code').name), [1, 1.25, 0.1, 5]);
  assert.deepEqual(priceOf(normalizeModel('claude-opus-5-5', 'claude-code').name), [4, 5, 0.2, 20]);
  assert.equal(priceOf('Claude Opus 5.55'), null, 'a prefix needs a space after it');
  assert.equal(priceOf('GPT-6 Astra'), null);
});

const day = (n) => `2026-03-${String(n).padStart(2, '0')}`;
const ev = (n, model, tokens, agent = 'claude-code') => ({ agent, day: day(n), model, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0, ...tokens } });

test('Claude Code dollars per day with priced tokens, other agents and unpriced models left out', () => {
  // each day: 1M output on Opus 5.5 ($20) and 10M cache reads ($2): $22 a day
  const events = [];
  for (let n = 1; n <= 8; n++) events.push(ev(n, 'claude-opus-5-5', { output: 1e6, cacheRead: 1e7 }));
  events.push(ev(9, 'gpt-6-astra', { output: 1e9 }, 'codex'), ev(10, 'some-new-model', { output: 1e9 }), ev(11, 'claude-opus-5-5', null));
  events[events.length - 1].tokens = null;
  const r = rankOf(events, normalizeModel);
  assert.equal(r.days, 8);
  assert.equal(r.usdPerDay, 22);
  assert.equal(r.basis, 'claude-code-usd-per-active-day');
  assert.equal(r.top, Math.ceil(shareAbove(22)));
  assert.ok(r.top > 10 && r.top < 26);
});

test('under 7 priced days no rank; a top past 50% is not shown; under 1% is top 1%', () => {
  const few = [1, 2, 3, 4, 5, 6].map((n) => ev(n, 'claude-opus-5-5', { output: 1e8 }));
  assert.equal(rankOf(few, normalizeModel), null);
  const light = [1, 2, 3, 4, 5, 6, 7].map((n) => ev(n, 'claude-haiku-5-5', { output: 1e6 }));
  assert.equal(rankOf(light, normalizeModel).top, null, '$0.50 a day');
  const heavy = [1, 2, 3, 4, 5, 6, 7].map((n) => ev(n, 'claude-opus-5-5', { output: 1e7 }));
  const r = rankOf(heavy, normalizeModel);
  assert.equal(r.usdPerDay, 200);
  assert.ok(r.sharePercent < 1);
  assert.equal(r.top, topOf(shareAbove(200)));
  assert.ok(r.top >= 0.1 && r.top < 1);
});

test('the card\'s number rounds up: tenths under 1%, whole percents to 50', () => {
  assert.equal(topOf(0.422), 0.5);
  assert.equal(topOf(0.3), 0.3, 'a float such as 0.3 * 10 does not round up a tenth');
  assert.equal(topOf(0.02), 0.1);
  assert.equal(topOf(0.95), 1);
  assert.equal(topOf(1), 1);
  assert.equal(topOf(3.2), 4);
  assert.equal(topOf(50), 50);
  assert.equal(topOf(50.1), null);
});

test('the card: "top ~n% worldwide" across from the name for Claude Code only', () => {
  const d = sampleData();
  d.rank = { basis: 'claude-code-usd-per-active-day', usdPerDay: 170, days: 80, sharePercent: 0.422, top: 0.5 };
  assert.match(topPill(d, { id: 'claude-code' }), />top ~0\.5%<span[^>]*>worldwide<\/span></);
  assert.match(topPill({ ...d, rank: { ...d.rank, top: 4 } }, { id: 'claude-code' }), />top ~4%<span/);
  assert.doesNotMatch(topPill(d, { id: 'claude-code' }), /est\.|approx/i);
  assert.equal(topPill(d, { id: 'codex' }), '', 'the estimate is about Claude Code alone');
  assert.equal(topPill({ ...d, rank: { ...d.rank, top: null } }, { id: 'claude-code' }), '');
  assert.equal(topPill({ ...d, rank: null }, { id: 'claude-code' }), '');
});

test('the GitHub picture: the login in the address and nothing else, a small image only', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const seen = [];
  const ok = async (url, init) => {
    seen.push({ url, init });
    return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  };
  const got = await githubAvatar('IskakovDamir', ok);
  assert.equal(got, `data:image/jpeg;base64,${jpeg.toString('base64')}`);
  assert.ok(isAvatar(got));
  assert.equal(seen[0].url, 'https://github.com/IskakovDamir.png?size=136');
  assert.deepEqual(Object.keys(seen[0].init.headers), ['User-Agent']);

  let called = false;
  const spy = async () => {
    called = true;
    return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  };
  for (const bad of ['../etc', 'a b', '', null, 'x'.repeat(40), '-lead']) assert.equal(await githubAvatar(bad, spy), null, String(bad));
  assert.equal(called, false, 'a login that is not one is never sent');

  assert.equal(await githubAvatar('octocat', async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })), null);
  assert.equal(await githubAvatar('octocat', async () => new Response('', { status: 404 })), null);
  assert.equal(await githubAvatar('octocat', async () => new Response(Buffer.alloc(600 * 1024), { headers: { 'content-type': 'image/png' } })), null);
  assert.equal(await githubAvatar('octocat', async () => { throw new Error('offline'); }), null);
});

test('the card draws the picture only when it is one; otherwise the design’s empty ring', () => {
  const d = sampleData();
  const png = `data:image/png;base64,${Buffer.from('png').toString('base64')}`;
  d.meta = { ...d.meta, user: 'octocat', avatar: png };
  assert.ok(renderShare(d).includes(`<img src="${png}"`));
  for (const bad of ['javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/a.png', 'data:image/png;base64,"><script>']) {
    d.meta.avatar = bad;
    const html = renderShare(d);
    assert.ok(!html.includes(bad), bad);
    assert.match(html, /data-art="share-avatar"/);
  }
});
