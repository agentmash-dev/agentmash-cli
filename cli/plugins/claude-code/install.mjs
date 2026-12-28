// Putting the agentmash plugin into Claude Code, and taking it out again:
// what `npx agentmash login`, `npx agentmash claude`, `doctor`, `status` and
// `logout` do for Claude Code (cli/agentmash.mjs calls these and prints).
//
// The plugin comes from a copy of our marketplace inside the npm package,
// copied to ~/.agentmash/claude/marketplace and registered with Claude Code as
// a directory marketplace, which Claude Code reads in place: the plugin always
// matches the CLI that installed it, needs no network and no GitHub export to
// be current, and a later `npx agentmash@latest login` updates it by copying.
// It is named `agentmash`, the one name every marketplace of ours has
// (agentmash-dev/agentmash-crew's too), so the plugin is agentmash@agentmash
// wherever it came from and can never be installed twice. Ours lists the
// crew's two plugins as well, so someone who has it never needs the crew's:
// Claude Code refuses a second marketplace of the same name ("its source
// doesn't match its extraKnownMarketplaces entry"), and `/plugin install
// agentmash-crew@agentmash` installs the crew from ours (checked with Claude
// Code 2.1.304 in a throwaway CLAUDE_CONFIG_DIR, see the recon note).
//
// Every change goes through Claude Code's own `claude plugin` commands, so
// its settings and caches are only ever written by Claude Code. The one file
// this module writes in Claude Code's folder is settings.json, to take out the
// hook entries login wrote there before the plugin carried them, and only
// after a copy of the file is kept beside it.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTool, which } from '../../agent-kit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const MARKETPLACE = 'agentmash';
export const PLUGIN = 'agentmash';
export const PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;
/** The marketplace inside the package (or this checkout), copied out whole. */
export const PACKED = path.join(HERE, 'marketplace');

export const agentmashHome = (env = process.env) => path.join(env.AGENTMASH_HOME || os.homedir(), '.agentmash');
export const localMarketplace = (env = process.env) => path.join(agentmashHome(env), 'claude', 'marketplace');
export const claudeConfigDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
export const claudeSettings = (env = process.env) => path.join(claudeConfigDir(env), 'settings.json');

/** The `claude` command on the tool path, or null. AGENTMASH_CLAUDE_BIN wins, for a Claude Code that lives elsewhere. */
export function findClaude(places, env = process.env) {
  if (env.AGENTMASH_CLAUDE_BIN && fs.existsSync(env.AGENTMASH_CLAUDE_BIN)) return env.AGENTMASH_CLAUDE_BIN;
  return which('claude', places.toolPath);
}

/** `claude plugin ...`, briefly. Installing reads a marketplace and copies files, so it gets a minute. */
const plugin = (bin, args, places, timeout = 60_000) => runTool(bin, ['plugin', ...args], places, timeout);

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const samePath = (a, b) => {
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  return Boolean(a && b) && real(a) === real(b);
};

/** The marketplaces Claude Code knows, as `claude plugin marketplace list --json` says them, or null when it cannot say. */
export function marketplaces(bin, places) {
  const res = plugin(bin, ['marketplace', 'list', '--json'], places, 20_000);
  const list = res.ok ? parse(res.stdout) : null;
  return Array.isArray(list) ? list : null;
}

/** The plugins installed, as `claude plugin list --json` says them, or null when it cannot say. */
export function installed(bin, places) {
  const res = plugin(bin, ['list', '--json'], places, 20_000);
  const list = res.ok ? parse(res.stdout) : null;
  return Array.isArray(list) ? list : null;
}

/** Whether a registered marketplace's own file lists the agentmash plugin. */
function listsPlugin(entry) {
  const where = entry?.installLocation || entry?.path;
  if (!where) return false;
  try {
    const file = parse(fs.readFileSync(path.join(where, '.claude-plugin', 'marketplace.json'), 'utf8'));
    return Array.isArray(file?.plugins) && file.plugins.some((p) => p?.name === PLUGIN);
  } catch {
    return false;
  }
}

/**
 * Copy the packed marketplace to ~/.agentmash/claude/marketplace, replacing
 * what an earlier version left: written beside it first, then swapped in, so a
 * session reading the plugin in place never sees half of it.
 */
export function copyMarketplace(env = process.env, from = PACKED) {
  const to = localMarketplace(env);
  const next = `${to}.next-${process.pid}`;
  const old = `${to}.old-${process.pid}`;
  fs.rmSync(next, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  // the marketplace and the plugin, not the mod's tests or the engine's types beside them
  fs.cpSync(from, next, {
    recursive: true,
    filter: (src) => {
      const parts = path.relative(from, src).split(path.sep);
      return !parts.includes('test') && !parts.join('/').includes('.claude-plugin/types');
    },
  });
  if (fs.existsSync(to)) fs.renameSync(to, old);
  fs.renameSync(next, to);
  fs.rmSync(old, { recursive: true, force: true });
  return to;
}

/**
 * Install or update the plugin at user scope. { ok, status, from, why }:
 * status 'installed', 'updated' or 'already'; from 'local' (our copy) or
 * 'github' (a marketplace named agentmash from GitHub that lists it); ok false
 * with `why`, one sentence, when it could not be done, and then nothing of
 * Claude Code's was changed beyond what Claude Code itself reported.
 */
export function installPlugin({ places, env = process.env, bin = findClaude(places, env) } = {}) {
  if (!bin) return { ok: false, why: "Claude Code's `claude` command is not on this machine's PATH, so we kept its hooks in its settings file." };
  const known = marketplaces(bin, places);
  if (!known) return { ok: false, why: 'Claude Code did not list its marketplaces, so we kept its hooks in its settings file.' };
  const local = copyMarketplace(env);
  const ours = known.find((m) => m?.name === MARKETPLACE);
  let from = 'local';
  if (!ours) {
    const added = plugin(bin, ['marketplace', 'add', local], places);
    if (!added.ok) return { ok: false, why: `Claude Code did not add our marketplace (${firstLine(added)}), so we kept its hooks in its settings file.` };
  } else if (ours.source === 'directory' && samePath(ours.path, local)) {
    // read in place: the copy above is the update, and Claude Code is told the folder changed
    plugin(bin, ['marketplace', 'update', MARKETPLACE], places);
  } else {
    // someone added agentmash-dev/agentmash-crew (or our public repository): the same name, so use it when it lists the plugin
    plugin(bin, ['marketplace', 'update', MARKETPLACE], places);
    if (!listsPlugin(ours)) {
      return {
        ok: false,
        why:
          `Your marketplace named ${MARKETPLACE} comes from ${ours.repo || ours.url || ours.path || 'elsewhere'} and does not list the agentmash plugin yet, ` +
          'so we kept its hooks in its settings file. Run npx agentmash login again once it does.',
      };
    }
    from = 'github';
  }
  const before = (installed(bin, places) ?? []).find((p) => p?.id === PLUGIN_ID);
  if (before) {
    if (before.enabled === false) plugin(bin, ['enable', PLUGIN_ID, '--scope', 'user'], places);
    if (from === 'github') plugin(bin, ['update', PLUGIN_ID], places);
  } else {
    const done = plugin(bin, ['install', PLUGIN_ID, '--scope', 'user'], places);
    if (!done.ok) return { ok: false, why: `Claude Code did not install the plugin (${firstLine(done)}), so we kept its hooks in its settings file.` };
  }
  const after = (installed(bin, places) ?? []).find((p) => p?.id === PLUGIN_ID);
  if (!after || after.enabled === false) return { ok: false, why: 'Claude Code did not report the plugin as installed and on, so we kept its hooks in its settings file.' };
  return { ok: true, status: !before ? 'installed' : before.version !== after.version ? 'updated' : 'already', from, version: after.version };
}

const firstLine = (res) => `${res.stderr || res.stdout}`.split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 160) ?? 'no reason given';

/**
 * Take the plugin out: uninstalled at user scope, and our marketplace with the
 * copy it reads, unless another plugin from it (the crew) is still installed.
 * A marketplace named agentmash that is not ours is left alone.
 * { removed, kept } where `kept` says what stayed and why, in one sentence.
 */
export function uninstallPlugin({ places, env = process.env, bin = findClaude(places, env) } = {}) {
  if (!bin) return { removed: false };
  const list = installed(bin, places) ?? [];
  const had = list.some((p) => p?.id === PLUGIN_ID);
  if (had) plugin(bin, ['uninstall', PLUGIN_ID, '--scope', 'user'], places);
  const ours = (marketplaces(bin, places) ?? []).find((m) => m?.name === MARKETPLACE && m.source === 'directory' && samePath(m.path, localMarketplace(env)));
  const others = list.filter((p) => p?.id !== PLUGIN_ID && String(p?.id).endsWith(`@${MARKETPLACE}`)).map((p) => p.id);
  let kept = null;
  if (ours && others.length === 0) {
    plugin(bin, ['marketplace', 'remove', MARKETPLACE], places);
    fs.rmSync(path.dirname(localMarketplace(env)), { recursive: true, force: true });
  } else if (ours) {
    kept = `kept the ${MARKETPLACE} marketplace, which ${others.join(' and ')} still ${others.length === 1 ? 'comes' : 'come'} from`;
  }
  return { removed: had, kept };
}

/**
 * Which form agentmash takes in Claude Code: the plugin from our copy
 * ('plugin'), the plugin from a marketplace on GitHub ('marketplace'), or none
 * (undefined), with its version. For doctor, status and `tools`, so it reads
 * Claude Code's own record of what is installed (plugins/installed_plugins.json,
 * known_marketplaces.json and the enabledPlugins setting) instead of starting
 * `claude plugin list`, which takes a second or more; a record in a shape it
 * does not know reads as none, and doctor then says so in its own line.
 */
export function pluginForm(env = process.env) {
  const dir = claudeConfigDir(env);
  const read = (file) => {
    try {
      return parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  };
  const record = read(path.join(dir, 'plugins', 'installed_plugins.json'));
  const entries = record?.version === 2 && Array.isArray(record.plugins?.[PLUGIN_ID]) ? record.plugins[PLUGIN_ID] : [];
  const user = entries.find((e) => e?.scope === 'user') ?? entries[0];
  if (!user) return { plugin: undefined };
  if (read(claudeSettings(env))?.enabledPlugins?.[PLUGIN_ID] === false) return { plugin: undefined, disabled: true, version: user.version };
  const source = read(path.join(dir, 'plugins', 'known_marketplaces.json'))?.[MARKETPLACE]?.source;
  const fromLocal = source?.source === 'directory' && samePath(source.path, localMarketplace(env));
  return { plugin: fromLocal ? 'plugin' : 'marketplace', version: user.version };
}

// ---------------------------------------------------------------- the settings entries login wrote before

/**
 * `settings` without the hook entries `isOurs` recognises, every other key and
 * entry as it was, and an event left with no entries dropped: { settings,
 * removed } with how many entries went.
 */
export function withoutOurHooks(settings, isOurs) {
  if (!settings?.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) return { settings, removed: 0 };
  let removed = 0;
  const hooks = {};
  for (const [event, entries] of Object.entries(settings.hooks)) {
    if (!Array.isArray(entries)) {
      hooks[event] = entries;
      continue;
    }
    const kept = entries.filter((entry) => !isOurs(entry));
    removed += entries.length - kept.length;
    if (kept.length) hooks[event] = kept;
  }
  const next = { ...settings, hooks };
  if (Object.keys(hooks).length === 0) delete next.hooks;
  return { settings: next, removed };
}

/** Where the copy of a settings file is kept before agentmash changes it: beside it, with the time in its name. */
export const backupName = (file, now = new Date()) => `${file}.agentmash-backup-${now.toISOString().replace(/[:.]/g, '-')}`;

/** The settings file's text as it is now, or null when there is none: what the copy is made of, read before anything changes it. */
export function readSettingsText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Take login's hook entries out of Claude Code's settings now that the plugin
 * carries them: a copy of the file first, then the file written back with
 * only those entries gone. The copy is `original`, the text read before the
 * plugin was installed (Claude Code's install writes the file too), so it is
 * the file exactly as it was before agentmash or Claude Code changed anything;
 * left out, it is the file as it is now. { removed, backup } (backup null when
 * there was nothing to take out, and nothing was written), or { removed: 0,
 * invalid: true } for a file that is not JSON, which is left alone. `write`
 * writes the file back (writeFileSafely in cli/agentmash.mjs).
 */
export function moveHooksToPlugin(file, isOurs, { original = null, write = (f, text) => fs.writeFileSync(f, text), now = new Date() } = {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { removed: 0, backup: null };
  }
  const settings = parse(text);
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { removed: 0, invalid: true };
  const { settings: next, removed } = withoutOurHooks(settings, isOurs);
  if (removed === 0) return { removed: 0, backup: null };
  const backup = backupName(file, now);
  if (original !== null) fs.writeFileSync(backup, original);
  else fs.copyFileSync(file, backup);
  write(file, JSON.stringify(next, null, 2) + '\n');
  return { removed, backup };
}
