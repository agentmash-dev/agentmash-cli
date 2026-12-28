// Which glow stories a person's story has, in the design's order: every
// story whose data says something (a module's thin(d) is null), drawn.

import * as cover from './cover.mjs';
import * as tokens from './tokens.mjs';
import * as spent from './spent.mjs';
import * as topAgent from './top-agent.mjs';
import * as rivalry from './rivalry.mjs';
import * as network from './network.mjs';
import * as eras from './eras.mjs';
import * as agentmash from './agentmash.mjs';
import * as words from './words.mjs';
import * as peak from './peak.mjs';
import * as share from './share.mjs';
import * as outro from './outro.mjs';
import { GLOW_ORDER } from './order.mjs';

export { GLOW_ORDER };

/** @type {Record<string, { key: string, w: number, h: number, label: string, thin(d: object): string | null, render(d: object, nav: { index: number, total: number }): string, renderX(d: object, nav: { index: number, total: number }): string }>} */
export const GLOW_STORIES = { cover, tokens, spent, 'top-agent': topAgent, rivalry, network, eras, agentmash, words, peak, share, outro };

/**
 * The keys of this person's story, in order: the ones their data can fill.
 * @param {import('../types').WrappedData} d
 */
export function glowKeys(d) {
  return GLOW_ORDER.filter((key) => !GLOW_STORIES[key].thin(d));
}

/**
 * Every story drawn: { key, w, h, label, html }.
 * @param {import('../types').WrappedData} d
 */
export function renderGlowStory(d) {
  const keys = glowKeys(d);
  return keys.map((key, index) => {
    const mod = GLOW_STORIES[key];
    return { key, w: mod.w, h: mod.h, label: mod.label, html: mod.render(d, { index, total: keys.length }) };
  });
}

/**
 * The same stories as X posts, 1920x1080 (the design's "x export · 16:9"):
 * { key, w, h, label, html }, the same keys in the same order.
 * @param {import('../types').WrappedData} d
 */
export function renderGlowStoryX(d) {
  const keys = glowKeys(d);
  return keys.map((key, index) => {
    const mod = GLOW_STORIES[key];
    return { key, w: 1920, h: 1080, label: mod.label, html: mod.renderX(d, { index, total: keys.length }) };
  });
}
