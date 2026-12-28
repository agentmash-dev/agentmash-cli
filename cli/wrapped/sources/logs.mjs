// The agents' prompt logs, for the months their transcripts no longer cover.
//
// Claude Code deletes a session's transcript after cleanupPeriodDays (30 by
// default), so a person who never changed it has a month of token counts on
// disk. It keeps a log of every prompt typed into it, history.jsonl, which it
// does not clean up; Codex keeps one too (its sessions only from when they
// were made). A log line says when a prompt was typed, and the reader takes
// that and nothing else: it finds the time in the line with a pattern and
// never parses or keeps the prompt's text.
//
//   ~/.claude/history.jsonl (and in $CLAUDE_CONFIG_DIR): "timestamp": ms
//   $CODEX_HOME/history.jsonl (default ~/.codex): "ts": seconds
//
// The times become activity with no tokens: days, sessions (a gap of more
// than 30 minutes starting a new one, as everywhere else), hours with agents
// and streaks reach back to the first prompt, while every token number stays
// what the transcripts counted.

import fs from 'node:fs';
import path from 'node:path';
import { claudeRoots } from '../paths.mjs';
import { exists } from './files.mjs';

const GAP = 30 * 60 * 1000;

/** The prompt logs on this machine, by agent id: [file, pattern, unit to ms]. */
export function logFiles(env) {
  const claude = [...new Set(claudeRoots(env).map((root) => path.join(path.dirname(root), 'history.jsonl')))];
  const codexHome = env.vars?.CODEX_HOME || path.join(env.home, '.codex');
  return {
    'claude-code': claude.filter(exists).map((file) => ({ file, re: /"timestamp"\s*:\s*(\d{10,})/, scale: 1 })),
    codex: [path.join(codexHome, 'history.jsonl')].filter(exists).map((file) => ({ file, re: /"ts"\s*:\s*(\d{9,})/, scale: 1000 })),
  };
}

/**
 * When each prompt in an agent's logs was typed, inside the range, sorted.
 * @returns {Record<string, number[]>}
 */
export function promptTimes(env, range) {
  const out = {};
  for (const [agent, logs] of Object.entries(logFiles(env))) {
    const times = [];
    for (const { file, re, scale } of logs) {
      let text;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const line of text.split('\n')) {
        const m = re.exec(line);
        if (!m) continue;
        const t = Number(m[1]) * scale;
        if (t >= range.start && t < range.end) times.push(t);
      }
    }
    if (times.length) out[agent] = times.sort((a, b) => a - b);
  }
  return out;
}

/**
 * Activity events for the prompts typed before an agent's first transcript
 * event (`before`), so no day or session is counted twice: no tokens, a
 * session per run of prompts with no gap over 30 minutes.
 */
export function logEvents(agent, times, before) {
  const events = [];
  let n = 0;
  let last = -Infinity;
  for (const t of times) {
    if (t >= before) break;
    if (t - last > GAP) n++;
    last = t;
    events.push({ agent, t, session: `${agent}-log-${n}`, model: '', tokens: null, fromLog: true });
  }
  return events;
}
