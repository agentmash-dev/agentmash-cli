// When the person started with Claude Code, for the cover: Claude Code's
// config, which it never cleans up, keeps two dates its transcripts and
// prompt log may have long lost.
//
//   ~/.claude.json (and <dir>/.claude.json for ~/.claude, ~/.config/claude
//   and every $CLAUDE_CONFIG_DIR entry)
//     claudeCodeFirstTokenDate: ISO, the account's first token
//     firstStartTime: ISO, Claude Code's first start on this machine
//
// The file holds much more (the account, projects, settings): the reader
// parses it and reads these two top-level keys and nothing else, so only a
// date leaves it.

import fs from 'node:fs';
import path from 'node:path';
import { claudeRoots } from '../paths.mjs';

const KEYS = ['claudeCodeFirstTokenDate', 'firstStartTime'];

/** Claude Code's config files: ~/.claude.json and .claude.json in every folder claudeRoots names. */
export function claudeConfigFiles(env) {
  return [...new Set([path.join(env.home, '.claude.json'), ...claudeRoots(env).map((root) => path.join(path.dirname(root), '.claude.json'))])];
}

/**
 * The earliest of the two dates across Claude Code's config files, in epoch
 * ms; null when none holds a valid date. A value that is not an ISO string,
 * does not parse or lies after `now` is left out.
 * @param {import('../paths.mjs').Env} env
 * @param {number} [now]
 * @returns {number | null}
 */
export function firstUse(env, now = Date.now()) {
  let first = null;
  for (const file of claudeConfigFiles(env)) {
    let config;
    try {
      config = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) continue;
    for (const key of KEYS) {
      const t = dateOf(config[key], now);
      if (t !== null && (first === null || t < first)) first = t;
    }
  }
  return first;
}

/** An ISO date string's epoch ms, or null when it is anything else, unparseable or in the future. */
function dateOf(value, now) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) && t > 0 && t <= now ? t : null;
}
