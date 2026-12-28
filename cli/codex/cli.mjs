// `npx agentmash codex`: the single entry point for Codex. It installs what is
// missing, then shows the wordmark and hands the terminal to Codex.
//   agentmash codex [--dry-run] [--yes] [--no-launch] [--no-anim] [-- codex args]
//   agentmash codex doctor
//   agentmash codex uninstall
//
// One command does both jobs on purpose. Someone who saw the last slide types
// one line and is in Codex with agentmash; the second time the same line finds
// everything in place and takes them straight in.

import fs from 'node:fs';
import readline from 'node:readline';
import { theme } from '../theme/theme.mjs';
import { compactMark } from '../theme/wordmark.mjs';
import { findCodex, handOver, intro, wrap } from './launch.mjs';
import { codexHome, hooksFeature, pieces, restoreConfig, runCodex } from './install.mjs';

export const USAGE = `
  npx agentmash codex              set agentmash up in Codex, then start Codex
  npx agentmash codex doctor       check every piece and say how to fix what is wrong
  npx agentmash codex uninstall    remove exactly what we added

  --dry-run     show every change without making it
  --yes         accept the defaults without asking
  --no-launch   set up, and do not start Codex
  --no-anim     draw the wordmark without the intro
  --hold        keep the wordmark on screen until you press a key

  Anything else is passed to Codex as it is: npx agentmash codex "fix the failing test"
`;

const OURS = new Set(['--dry-run', '--yes', '-y', '--no-launch', '--no-anim', '--hold', '--help', '-h']);

/** Our own flags, and everything else in order for Codex. A bare `--` sends all that follows to Codex. */
export function parse(argv) {
  const flags = new Set();
  const rest = [];
  let action = 'run';
  let i = 0;
  if (argv[0] === 'doctor' || argv[0] === 'uninstall') action = argv[i++];
  for (; i < argv.length; i++) {
    if (argv[i] === '--') {
      rest.push(...argv.slice(i + 1));
      break;
    }
    if (OURS.has(argv[i])) flags.add(argv[i] === '-y' ? '--yes' : argv[i] === '-h' ? '--help' : argv[i]);
    else rest.push(argv[i]);
  }
  return { action, flags, rest };
}

const NO_CODEX = [
  'We could not find Codex CLI on this machine.',
  'Install it with `npm install -g @openai/codex`, or install the ChatGPT desktop app on macOS, and run this command again.',
  'If Codex lives somewhere unusual, set AGENTMASH_CODEX_BIN to its path.',
];

/** Resolves on the next key press. Ctrl-C ends the command, as it would anywhere else. */
function anyKey(stdin) {
  return new Promise((resolve) => {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.once('data', (key) => {
      stdin.setRawMode(false);
      stdin.pause();
      if (key[0] === 3) process.exit(130);
      resolve();
    });
  });
}

/** Asks a yes or no question; the default is what Enter, `--yes` and a terminal nobody is at all give. */
async function confirm(question, { yes, fallback = true, input = process.stdin, output = process.stdout }) {
  if (yes || !input.isTTY) return fallback;
  const rl = readline.createInterface({ input, output });
  const answer = await new Promise((resolve) => rl.question(`  ${question} ${fallback ? '(Y/n)' : '(y/N)'} `, resolve));
  rl.close();
  if (!answer.trim()) return fallback;
  return /^y(es)?$/i.test(answer.trim());
}

/**
 * `ctx` is what the rest of the CLI already knows how to do, handed in so this
 * file never reaches into agentmash.mjs:
 *   version()            the package version
 *   signedIn()           whether this machine holds a sign-in
 *   login()              the browser sign-in, connecting Codex only
 *   connectCodex(), disconnectCodex(), codexConnected(), codexApproval()
 *   repo()               { root, connected } for the folder we are in, or null
 *   init()               connects this repository to a space
 *   status()             a promise for the status line's facts
 *   reachable()          a promise for whether the server answers
 */
export async function cmdCodex(argv, ctx, { out = process.stdout, env = process.env } = {}) {
  const { action, flags, rest } = parse(argv);
  const t = theme(out, env);
  // Every screen of this command is the same three things: the small wordmark, then lines that each start
  // with a mark saying how the line stands (done, yours to do, wrong), then one closing sentence in white.
  // A sentence that wraps hangs under its own first word, so the marks stay in a column the eye can run down.
  const line = (mark, sentence, paint = (x) => x) => {
    wrap(sentence, (out.columns || 100) - 2).forEach((text, i) => out.write(`  ${i === 0 ? mark : ' '} ${paint(text)}\n`));
  };
  const head = (sentence) => out.write(`\n  ${compactMark(t.depth)}${t.depth ? '\x1b[0m' : ''}  ${t.muted(sentence)}\n\n`);
  const done = (sentence) => line(t.blue('●'), sentence);
  const plain = (sentence) => line(t.muted('·'), sentence, t.muted);
  const say = (sentence) => line(' ', sentence, (x) => t.white(t.bold(x)));
  const problem = (sentence) => line(t.warn('▲'), sentence);

  if (flags.has('--help')) {
    out.write(USAGE);
    return;
  }

  const codex = findCodex(env);
  if (!codex) {
    head('could not find Codex');
    problem(NO_CODEX[0]);
    NO_CODEX.slice(1).forEach(plain);
    out.write('\n');
    process.exitCode = 1;
    return;
  }
  const list = pieces({ codex, env, ctx });

  if (action === 'doctor') return doctor({ codex, list, ctx, say, problem, done, head, out, env });
  if (action === 'uninstall') return uninstall({ list, say, done, plain, head, out, env, dry: flags.has('--dry-run') });

  const dry = flags.has('--dry-run');
  const yes = flags.has('--yes');
  const todo = list.filter((piece) => piece.check() !== null);
  const needsLogin = !ctx.signedIn();
  const feature = hooksFeature(codex, env);
  const hooksOff = feature && !feature.on;

  // a second run with everything in place prints nothing here and goes straight to the wordmark
  if (dry || needsLogin || todo.length || hooksOff) {
    head(dry ? 'a dry run: we show every change and make none' : 'setting up Codex');
    if (needsLogin) {
      if (dry) plain('We would sign you in to agentmash in your browser with GitHub.');
      else {
        // sign-in comes before any write: with no network it fails here, and nothing is left half-written
        await ctx.login();
        done('We signed you in to agentmash.');
      }
    }
    for (const piece of todo) {
      if (dry) plain(piece.say.replace(/^We /, 'We would '));
      else {
        piece.apply();
        done(piece.did);
      }
    }
    if (hooksOff) {
      // the flag changes how Codex behaves for every hook the person has, not only ours, so it is theirs to decide
      if (dry) plain(`We would ask before turning on the Codex "${feature.name}" feature, which the check before each edit needs.`);
      else if (await confirm(`Codex has its "${feature.name}" feature off, and the check before each edit needs it. Turn it on?`, { yes })) {
        runCodex(codex, ['features', 'enable', feature.name], env);
        done(`We turned the Codex "${feature.name}" feature on.`);
      } else {
        plain('We left it off. The AGENTS.md block still asks Codex to check before it edits.');
      }
    }
    const repo = await ctx.repo();
    if (repo && !repo.connected) {
      if (dry) plain('We would offer to connect this repository to a space.');
      else if (await confirm('This repository is not connected to a space yet. Connect it now?', { yes })) await ctx.init();
    }
    if (dry) {
      out.write('\n');
      say('Nothing was changed.');
      out.write('\n');
      return;
    }
    if (todo.length) plain('Your own files are kept beside the changed ones, as .before-agentmash.');
    const approval = ctx.codexApproval();
    if (approval && approval.approved < approval.total) {
      problem('One step is yours: when Codex says hooks need review, choose "Trust all and continue". It runs no hook until you do.');
    }
    const left = list.map((piece) => piece.check()).filter(Boolean);
    left.forEach(problem);
    out.write('\n');
    if (!left.length) say('Everything is in place.');
  }

  if (flags.has('--no-launch')) {
    plain('Start Codex with `npx agentmash codex` whenever you are ready.');
    out.write('\n');
    return;
  }
  await intro({ version: ctx.version(), status: ctx.status(), noAnim: flags.has('--no-anim'), stream: out, env });
  // Codex takes the whole screen the moment it starts, so the wordmark is seen for under a second. That is
  // right for someone at work. In front of a room the person talking needs it to stay until they are ready,
  // and --hold is for that: nothing else waits on a key.
  if (flags.has('--hold') && out.isTTY && process.stdin.isTTY) {
    out.write(`  ${t.muted('Press any key to start Codex.')}\n`);
    await anyKey(process.stdin);
  }
  process.exitCode = await handOver(codex, rest, { env });
}

/** Every piece, one sentence each: what is fine in muted, what is wrong with its fix. */
async function doctor({ codex, list, ctx, say, problem, done, head, out, env }) {
  head('doctor');
  let wrong = 0;
  const fine = done;
  const bad = (sentence) => {
    wrong += 1;
    problem(sentence);
  };

  try {
    fine(`Codex is installed: ${runCodex(codex, ['--version'], env).trim()}.`);
  } catch {
    bad('Codex is installed but did not answer `--version`; reinstall Codex and run this again.');
  }
  for (const piece of list) {
    const fix = piece.check();
    if (fix) bad(fix);
    else fine(piece.ok);
  }
  const feature = hooksFeature(codex, env);
  if (feature && !feature.on) bad(`The Codex "${feature.name}" feature is off, so the check before each edit cannot run; turn it on with \`codex features enable ${feature.name}\`.`);
  else if (feature) fine(`The Codex "${feature.name}" feature is on.`);
  const approval = ctx.codexApproval();
  if (approval && approval.approved < approval.total) bad('Codex does not trust the agentmash hooks yet; open Codex, type /hooks, and approve agentmash.');
  else if (approval) fine('Codex trusts the agentmash hooks.');
  if (ctx.signedIn()) fine('This machine is signed in to agentmash.');
  else bad('This machine is not signed in to agentmash; run `npx agentmash codex` and sign in with GitHub.');
  if (await ctx.reachable()) fine('The agentmash server answers.');
  else bad('We could not reach the agentmash server; check your network. Work continues meanwhile, since the check before each edit never blocks on it.');

  out.write('\n');
  say(wrong ? `We found ${wrong} thing${wrong === 1 ? '' : 's'} to fix.` : 'Everything is in place.');
  out.write('\n');
  if (wrong) process.exitCode = 1;
}

/** Takes the pieces out in reverse order, then gives the person's own config back when nothing else changed it. */
async function uninstall({ list, say, done, plain, head, out, env, dry }) {
  head(dry ? 'a dry run of uninstall' : 'leaving Codex');
  if (!fs.existsSync(codexHome(env))) {
    say('There is no Codex folder on this machine, so there is nothing of ours to remove.');
    out.write('\n');
    return;
  }
  // every piece is asked to go, in place or not: each remove looks for its own marks and leaves the rest,
  // and a piece that is half there (one prompt of ours beside one of the person's) still has something to take out
  if (!dry) for (const piece of [...list].reverse()) piece.remove();
  if (!dry) restoreConfig(env);
  const what = 'the agentmash hooks, MCP server, plugin, prompts and AGENTS.md block from Codex';
  if (dry) plain(`We would remove ${what}, and nothing else.`);
  else done(`We removed ${what}, and nothing else.`);
  plain('Your agentmash sign-in is kept, because your other agents may use it. `npx agentmash logout` removes it.');
  out.write('\n');
}
