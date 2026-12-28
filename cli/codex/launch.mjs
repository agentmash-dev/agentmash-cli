// `agentmash codex`, the part a person sees: the wordmark, one line about
// their space, the commands worth knowing, and then Codex itself.
//
// Codex does not let anything restyle its interface, so the agentmash look
// lives in the second before it starts. That second is all we take: the status
// line waits on the network for a bounded time and is dropped when the answer
// is late, because someone who typed a command to start Codex is waiting for
// Codex, not for us.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { theme } from '../theme/theme.mjs';
import { playSweep, wordmark } from '../theme/wordmark.mjs';

/** Where the ChatGPT desktop app keeps its Codex CLI on macOS: the only Codex many people have, and not on PATH. */
export const APP_CODEX = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';

/** How long the status line may wait for the server. The whole start stays under a second with the animation. */
const STATUS_BUDGET_MS = 700;

/**
 * The Codex binary to run, or null. AGENTMASH_CODEX_BIN is for a Codex kept
 * somewhere unusual (and for tests); then PATH; then the desktop app's copy.
 */
export function findCodex(env = process.env, platform = process.platform) {
  const named = env.AGENTMASH_CODEX_BIN;
  if (named) return isFile(named) ? named : null;
  const names = platform === 'win32' ? ['codex.cmd', 'codex.exe', 'codex'] : ['codex'];
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const file = path.join(dir, name);
      if (isFile(file)) return file;
    }
  }
  if (platform === 'darwin' && isFile(APP_CODEX)) return APP_CODEX;
  return null;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * A person's name as a sentence would write it. A GitHub login typed in lower
 * case ("alim") is given its capital, since a login is the same in either
 * case and a name in the middle of a sentence reads as a typo without one. A
 * name with a capital, a space or an @ in it already is left exactly as it is.
 */
export const asName = (name) => (/^[a-z][a-z0-9-]*$/.test(name) ? name[0].toUpperCase() + name.slice(1) : name);

/** "Alim", "Alim and Dias", "Alim, Dias and Aru". */
export function names(list) {
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}

/**
 * The calm line under the wordmark, as [muted, white] runs, written as a
 * sentence: the version, the space, and who is online with how many agents.
 * Each fact we do not have is left out, never guessed.
 */
export function statusSentence({ version, space, online = [], agents = 0, signedIn = true, connected = true }) {
  const lead = `agentmash ${version}.`;
  if (!signedIn) return [lead, ' This machine is not signed in yet.'];
  if (!connected) return [lead, ' This folder is not connected to a space yet.'];
  const where = space ? `Space ${space}` : 'Your space';
  if (!online.length) return [lead, ` ${where}, and nobody else is online right now.`];
  const verb = online.length === 1 ? 'is' : 'are';
  const count = agents ? ` with ${agents} agent${agents === 1 ? '' : 's'}` : '';
  return [lead, ` ${where}, ${names(online.map(asName))} ${verb} online${count}.`];
}

/**
 * The commands most worth knowing, in the form this Codex takes them, each
 * with what it does. Codex 0.169 has no custom prompts in its `/` menu, so the
 * form is `$name`, which completes to the plugin's skill.
 *
 * A list and not a sentence: this is the one place a person looks a command
 * up, and a name at the start of a line is found faster than one inside prose.
 */
export const COMMANDS = [
  ['$mash', 'see your team and what every agent is working on'],
  ['$orchestrate', 'split a goal across a team of subagents'],
  ['$who', 'see who touched a file, and when'],
  ['$ask', 'put a question to a teammate\'s agent'],
];

/**
 * Breaks a sentence into lines that fit, each behind the screen's two-column
 * margin. A terminal's own wrap would start the second line at column zero and
 * break the left edge every agentmash screen keeps.
 */
export function wrap(text, columns) {
  const room = Math.max(20, columns - 4);
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > room) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** True when the intro may animate: a real terminal, with colour, not CI, and not asked to stay still. */
export function mayAnimate({ stream = process.stdout, stdin = process.stdin, env = process.env, noAnim = false, depth }) {
  return Boolean(!noAnim && depth && stream.isTTY && stdin.isTTY && !env.CI && env.TERM !== 'dumb');
}

/**
 * Draws the screen above Codex. `status` is a promise for the facts of the
 * status line; it is given STATUS_BUDGET_MS in all, and the animation runs
 * inside that wait, so a slow server costs the person nothing they can see.
 */
export async function intro({ version, status, noAnim = false, stream = process.stdout, stdin = process.stdin, env = process.env }) {
  const t = theme(stream, env);
  const columns = stream.columns || 80;
  const late = new Promise((resolve) => setTimeout(() => resolve(null), STATUS_BUDGET_MS));
  const facts = Promise.race([Promise.resolve(status).catch(() => null), late]);

  stream.write('\n');
  if (mayAnimate({ stream, stdin, env, noAnim, depth: t.depth })) {
    await playSweep(stream, { columns, depth: t.depth, stdin });
  } else {
    stream.write(wordmark({ columns, depth: t.depth }).join('\n') + '\n');
  }

  const known = await facts;
  const [lead, rest] = statusSentence({ version, ...(known ?? { signedIn: true, connected: false }) });
  // when the answer was late we say only the version: a wrong "not connected" would be worse than silence
  // the status sentence is wrapped whole, then painted: its first words are muted and the rest white
  const statusLines = wrap(lead + (known ? rest : ''), columns);
  let muted = lead.length;
  stream.write('\n');
  for (const line of statusLines) {
    const dim = line.slice(0, Math.max(0, muted));
    stream.write(`  ${t.muted(dim)}${t.white(line.slice(dim.length))}\n`);
    muted -= line.length + 1;
  }
  stream.write('\n');
  // names in a column in blue, what each does in white beside it; a description that wraps hangs under its own start
  const pad = Math.max(...COMMANDS.map(([name]) => name.length)) + 3;
  for (const [name, does] of COMMANDS) {
    wrap(does, columns - pad).forEach((line, i) => stream.write(`  ${i ? ' '.repeat(pad) : t.blue(name.padEnd(pad))}${t.white(line)}\n`));
  }
  stream.write('\n');
  // the terminal's title names the space, so a split with `agentmash watch` beside it reads as one thing
  if (stream.isTTY && known?.space) stream.write(`\x1b]0;agentmash · ${known.space}\x07`);
}

/**
 * Hands the terminal to Codex with the person's own arguments, and resolves
 * with its exit code. stdio is inherited whole: from here on the terminal is
 * Codex's, and we write nothing more to it.
 */
export function handOver(codex, args, { env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(codex, args, { stdio: 'inherit', env });
    // Ctrl-C belongs to Codex while it runs; ending ourselves on it would leave Codex without a terminal
    const ignore = () => {};
    process.on('SIGINT', ignore);
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      process.off('SIGINT', ignore);
      resolve(signal ? 1 : (code ?? 0));
    });
  });
}
