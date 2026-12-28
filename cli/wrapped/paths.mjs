// Where each agent keeps its history on macOS, Linux and Windows. Every
// function takes an env ({ home, platform, vars }) so tests can point the
// readers at fixtures instead of the real home folder.

import os from 'node:os';
import path from 'node:path';

/** @typedef {{ home: string, platform: NodeJS.Platform, vars: Record<string, string | undefined> }} Env */

/** @returns {Env} */
export function realEnv() {
  return { home: os.homedir(), platform: process.platform, vars: process.env };
}

const unique = (list) => [...new Set(list.filter(Boolean).map((p) => path.resolve(p)))];

const configDirs = (env) =>
  (env.vars.CLAUDE_CONFIG_DIR ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** Claude Code's projects folders: ~/.claude, ~/.config/claude and every $CLAUDE_CONFIG_DIR entry. */
export function claudeRoots(env) {
  return unique([
    path.join(env.home, '.claude', 'projects'),
    path.join(env.vars.XDG_CONFIG_HOME || path.join(env.home, '.config'), 'claude', 'projects'),
    ...configDirs(env).map((dir) => path.join(dir, 'projects')),
  ]);
}

/** Claude Code's own config: ~/.claude.json, and <dir>/.claude.json for every $CLAUDE_CONFIG_DIR entry. */
export function claudeConfigs(env) {
  return unique([path.join(env.home, '.claude.json'), ...configDirs(env).map((dir) => path.join(dir, '.claude.json'))]);
}

/** ~/.claude/settings.json, where cleanupPeriodDays lives. */
export function claudeSettings(env) {
  const first = (env.vars.CLAUDE_CONFIG_DIR ?? '').split(',')[0]?.trim();
  return path.join(first || path.join(env.home, '.claude'), 'settings.json');
}

export function claudeStatsCache(env) {
  return path.join(env.home, '.claude', 'stats-cache.json');
}

/** $CODEX_HOME or ~/.codex */
export function codexHome(env) {
  return env.vars.CODEX_HOME || path.join(env.home, '.codex');
}

export function geminiHome(env) {
  return path.join(env.home, '.gemini');
}

/** Antigravity's conversation databases: the app's and the agy CLI's. */
export function antigravityConversationDirs(env) {
  return [path.join(env.home, '.gemini', 'antigravity', 'conversations'), path.join(env.home, '.gemini', 'antigravity-cli', 'conversations')];
}

/** The Antigravity app's own state folder, which says it is installed. */
export function antigravityAppDir(env) {
  return appSupport(env, 'Antigravity');
}

/** Cursor's app state: its globalStorage/state.vscdb holds the sign-in. */
export function cursorStateDb(env) {
  return path.join(appSupport(env, 'Cursor'), 'User', 'globalStorage', 'state.vscdb');
}

export function cursorAppDir(env) {
  return appSupport(env, 'Cursor');
}

/** ~/Library/Application Support/<app>, %APPDATA%\<app> or ~/.config/<app> */
function appSupport(env, app) {
  if (env.platform === 'darwin') return path.join(env.home, 'Library', 'Application Support', app);
  if (env.platform === 'win32') return path.join(env.vars.APPDATA || path.join(env.home, 'AppData', 'Roaming'), app);
  return path.join(env.vars.XDG_CONFIG_HOME || path.join(env.home, '.config'), app);
}

export function downloadsDir(env) {
  return path.join(env.vars.USERPROFILE && env.platform === 'win32' ? env.vars.USERPROFILE : env.home, 'Downloads');
}

/** Where the story is written: ~/.agentmash/wrapped/<year>/ */
export function outputDir(env, year) {
  return path.join(env.home, '.agentmash', 'wrapped', String(year));
}

/** ~/.claude/projects, written with ~ for the screen. */
export function tilde(env, p) {
  return p.startsWith(env.home + path.sep) ? `~${p.slice(env.home.length)}`.replaceAll('\\', '/') : p;
}
