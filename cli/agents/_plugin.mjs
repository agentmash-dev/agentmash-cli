// What the agents with a plugin of their own share: finding the package this
// CLI carries for a harness, putting a copy of it somewhere, and keeping a
// copy of a config file before login takes the entries the plugin replaces
// out of it. A file whose name starts with _ is a helper, not an agent
// (agents/index.mjs).
//
// The packages are generated into cli/plugins/<harness>/agentmash/ by
// cli/plugins/build.mjs and committed, and the published package carries
// them. A CLI that has no package for a harness (an older install, or a
// checkout before the build ran) connects that harness the way it always
// has, straight into its config: never less than before.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { exists } from '../agent-kit.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The package name every harness's plugin goes by. */
export const PLUGIN_NAME = 'agentmash';

/**
 * The package this CLI carries for `harness`, as a folder, or null.
 * AGENTMASH_PLUGINS_DIR stands in for cli/plugins (tests).
 */
export function packageDir(harness) {
  const root = process.env.AGENTMASH_PLUGINS_DIR || path.join(CLI, 'plugins');
  const dir = path.join(root, harness, PLUGIN_NAME);
  return exists(dir) ? dir : null;
}

/** Every file under `dir`, relative and with forward slashes, sorted: what a package is, for comparing two. */
export function filesIn(dir) {
  const out = [];
  const walk = (at, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(at, e.name), r);
      else if (e.isFile()) out.push(r);
    }
  };
  walk(dir, '');
  return out.sort();
}

/** Whether two folders hold the same files with the same bytes, leaving out the files `skip` names (a harness's own records). */
export function sameTree(a, b, skip = () => false) {
  const files = filesIn(a).filter((f) => !skip(f));
  const other = filesIn(b).filter((f) => !skip(f));
  if (files.length !== other.length || files.some((f, i) => f !== other[i])) return false;
  return files.every((f) => fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f))));
}

/**
 * `from` copied to `to`, whole: into a folder beside it first, then put in
 * its place, so a harness starting at that moment reads the old package or
 * the new one and never half of each, and a file the new one no longer has
 * is gone. Returns whether anything changed.
 */
export function placeTree(from, to) {
  if (exists(to) && sameTree(from, to)) return false;
  const parent = path.dirname(to);
  fs.mkdirSync(parent, { recursive: true });
  const tag = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const fresh = path.join(parent, `.${path.basename(to)}.agentmash-${tag}`);
  const old = path.join(parent, `.${path.basename(to)}.agentmash-old-${tag}`);
  try {
    fs.cpSync(from, fresh, { recursive: true });
    if (exists(to)) fs.renameSync(to, old);
    fs.renameSync(fresh, to);
  } finally {
    fs.rmSync(fresh, { recursive: true, force: true });
    fs.rmSync(old, { recursive: true, force: true });
  }
  return true;
}

/** Take a package folder of ours away: only when it is one (its manifest names agentmash), never anything else at that path. */
export function removeTree(dir, isOurs) {
  if (!exists(dir) || !isOurs(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

/** The stable folder a harness's own installer is pointed at: refreshed by every login, never the npx cache that goes. */
export const stableDir = (harness) => path.join(process.env.AGENTMASH_HOME || os.homedir(), '.agentmash', 'plugins', harness, PLUGIN_NAME);

/** The stable copy for `harness` gone, and the plugins folder with it once it holds no other harness's. */
export function removeStable(harness) {
  const dir = path.dirname(stableDir(harness));
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    fs.rmdirSync(path.dirname(dir));
  } catch {
    // another harness's copy is still there, or there was no folder
  }
}

/** What a config file is kept as, the first time login moves our entries out of it into a plugin. */
export const BEFORE_PLUGIN = '.before-agentmash-plugin';

/**
 * Whether `file`'s folder, or one above it inside the home folder, is a link
 * to somewhere else: a copy there would land in somebody's dotfiles
 * repository, tokens and all (the same rule keepBefore in agent-kit.mjs
 * follows).
 */
function inLinkedFolder(file) {
  const home = path.resolve(os.homedir());
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    try {
      if (fs.lstatSync(dir).isSymbolicLink()) return true;
    } catch {
      // not there
    }
    const up = path.dirname(dir);
    if (up === dir || !up.startsWith(home + path.sep)) return false;
    dir = up;
  }
}

/**
 * Keep `file` as it is now beside it, as <file>.before-agentmash-plugin, once:
 * before login takes our entries out of it for a plugin, so the move can be
 * undone by hand whatever happens. Not when there is no file, a copy is there
 * already, or it would land in a dotfiles repository. With the file's mode: a
 * config can hold a token.
 */
export function keepBeforePlugin(file) {
  const copy = `${file}${BEFORE_PLUGIN}`;
  if (!exists(file) || exists(copy) || inLinkedFolder(file)) return;
  try {
    fs.copyFileSync(fs.realpathSync(file), copy, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(copy, fs.statSync(file).mode & 0o7777);
  } catch {
    // another run kept it a moment ago, or the folder will not take it: the removal below is exact either way
  }
}
