// The launcher as a plugin carries it: run.mjs beside this file, with the
// package version and the harness's surface filled in, for an emitter to write into its package as
// scripts/agentmash.mjs. The version is filled at build time, not read at run
// time, because a plugin folder is copied on its own, away from any
// package.json, and its MCP fallback has to name the agentmash its commands
// were built for.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.mjs');
const PLACEHOLDER = '__AGENTMASH_VERSION__';
const SURFACE_PLACEHOLDER = '__AGENTMASH_SURFACE__';

/** Where the launcher goes inside every package, relative to the package's root. */
export const LAUNCHER_PATH = 'scripts/agentmash.mjs';

/**
 * The launcher's text for a package at `version`, for the harness whose id
 * is `harness` (cursor, gemini, ...): its hooks report as plugin:<harness>.
 * Throws on a version or an id that could break out of its string.
 */
export function launcherText(version, harness) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`${version} is not a package version the launcher can name`);
  if (!/^[a-z][a-z0-9-]*$/.test(harness ?? '')) throw new Error(`${harness} is not a harness id the launcher can report as`);
  const text = fs.readFileSync(RUN, 'utf8');
  for (const placeholder of [PLACEHOLDER, SURFACE_PLACEHOLDER]) {
    if (!text.includes(placeholder)) throw new Error(`${RUN} no longer holds ${placeholder}, so no package would carry it`);
  }
  return text.replace(PLACEHOLDER, version).replace(SURFACE_PLACEHOLDER, `plugin:${harness}`);
}
