// `npx agentmash meetings`: connect a note-taker, so that what a team decides
// in a meeting reaches its agents after one person's yes.
//
//   npx agentmash meetings [--json]
//   npx agentmash meetings connect granola|wispr [--yes] [--no-open]
//   npx agentmash meetings disconnect [granola|wispr]
//   npx agentmash meetings review             (meetings_review.mjs)
//
// Everything runs on this machine. The sign-in goes from the person's browser
// to the note-taker and back here, and the tokens stay in
// ~/.agentmash/meetings/ (hooks/meetings.mjs). Nothing of it is sent to
// agentmash.
//
// connect says what will happen and asks before it opens a browser. In an
// agent's shell there is nobody to ask, so there it says the same, opens
// nothing, and tells the agent to ask the person and run it again with --yes.
// That is enough, because only the person can finish the sign-in, in their own
// browser, and because connecting sends nothing to anybody.
//
// It is the one command a person needs: where this machine is not signed in to
// agentmash, or its hooks are too old, that is done first, at their terminal.
//
// Like inbox.mjs, this file reads its own arguments.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { agentShell, ownTerminal } from './inbox.mjs';

/** How long connect waits for the person's yes, and `claude` for saying who is signed in. */
const ASK_MS = 120_000;
const CLAUDE_MS = 10_000;
/** And how long it gets to answer a question, where it did not say so. */
const CLAUDE_ANSWER_MS = 45_000;
/** How long agentmash's own server gets to say whether it keeps decisions. */
const SERVER_MS = 8000;
/** How far back connect looks, to see that the notes can be read: as far as the first pass does. */
const FIRST_LOOK_MS = 48 * 60 * 60_000;
/** From when on it is said that no session has had the Claude account a note-taker was connected with. */
const ELSEWHERE_MS = 60 * 60_000;

const USAGE = `
  npx agentmash meetings [--json]
      which note-taker is connected, when it was last looked at, and what waits for your yes
  npx agentmash meetings connect granola
  npx agentmash meetings connect wispr
      sign in to Granola or Wispr Flow in your browser, on this machine only
        --yes       go on without the question (for an agent whose person said yes)
        --no-open   print the address and open no browser
  npx agentmash meetings disconnect [granola|wispr]
      end the sign-in and delete everything of it here; both, when none is named
  npx agentmash meetings review [--cancel D-14|--reopen D-9]
      save, drop or change what waits for your yes, or cancel or reopen what was decided
        --help      its options
`;

const on = (stream) => Boolean(stream.isTTY) && !process.env.NO_COLOR;
const paint = (yes, code) => (s) => (yes ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const green = paint(on(process.stdout), 32);
const dim = paint(on(process.stdout), 2);
const red = paint(on(process.stderr), 31);
const say = (text = '') => console.log(text === '' ? '' : `  ${text}`);

class UsageError extends Error {}
/** What ends the command: a sentence for the person, and exit code 1. */
class Failure extends Error {}

/** The names a note-taker may be called by. */
const NAMES = { granola: 'granola', wispr: 'wispr', 'wispr-flow': 'wispr', wisprflow: 'wispr' };
const SWITCHES = { '--yes': 'yes', '-y': 'yes', '--no-open': 'noOpen', '--json': 'json', '--help': 'help', '-h': 'help' };

/** The words after `meetings`: { action, provider, yes?, noOpen?, json?, help? }. Throws a UsageError. */
export function parseMeetingsArgs(argv) {
  const out = {};
  const words = [];
  for (const word of argv) {
    if (Object.hasOwn(SWITCHES, word)) out[SWITCHES[word]] = true;
    else if (word.startsWith('-')) throw new UsageError(`There is no option ${word}.`);
    else words.push(word.toLowerCase());
  }
  const [action = 'status', ...rest] = words;
  if (!['status', 'connect', 'disconnect'].includes(action)) throw new UsageError(`There is no such command: meetings ${action}.`);
  // "wispr flow" is how the product writes itself
  const name = rest.join('-');
  if (name && action === 'status') throw new UsageError('meetings takes no name: it says how each note-taker stands.');
  if (name && !Object.hasOwn(NAMES, name)) throw new UsageError(`agentmash can read Granola and Wispr Flow, and not ${rest.join(' ')}.`);
  if (!name && action === 'connect') throw new UsageError('Say which note-taker: granola or wispr.');
  return { ...out, action, provider: name ? NAMES[name] : null };
}

/** The meetings modules, from the hooks folder this command would install. */
async function load(hookDir) {
  const from = (file) => import(pathToFileURL(path.join(hookDir, file)).href);
  const [state, client, providers] = await Promise.all([from('meetings.mjs'), from('meetings_client.mjs'), from('meetings_providers.mjs')]);
  return { ...client, ...providers, ...state, lib: () => from('lib.mjs'), pick: () => from('meetings_pick.mjs'), observe: () => from('observe.mjs'), decided: () => from('mcp_decisions.mjs') };
}

/** "3 minutes ago", for a time as ISO text; null for none. */
export function ago(iso, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(iso ?? '')) / 60_000);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 1) return 'just now';
  const [count, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 48 * 60 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}

const accountOf = (account) => account?.email || account?.name || null;

// ── status ──────────────────────────────────────────────────────────────────

const several = (count, one, more) => (count === 1 ? `one ${one}` : `${count} ${more}`);

/** "2 decisions and one next step", or null when there is neither. */
export function whatWaits({ decisions, next_steps }) {
  const said = [decisions && several(decisions, 'decision', 'decisions'), next_steps && several(next_steps, 'next step', 'next steps')].filter(Boolean);
  return said.length ? said.join(' and ') : null;
}

async function status(m, args) {
  const all = m.connections();
  const { items } = m.waiting();
  const many = (kind) => items.filter((item) => item.kind === kind).length;
  const waits = { decisions: many('decision'), next_steps: many('next_step') };
  if (args.json) return console.log(JSON.stringify({ connections: all, waiting: waits }, null, 2));
  say();
  if (all.length === 0) {
    say('No note-taker is connected. Connect the one you use:');
    say('npx agentmash meetings connect granola');
    say('npx agentmash meetings connect wispr');
  }
  for (const c of all) {
    if (!c.signed_in) {
      say(`The sign-in to ${c.label} has ended. Connect it again with npx agentmash meetings connect ${c.provider}.`);
      continue;
    }
    const as = accountOf(c.account);
    const looked = ago(c.last_pass_at);
    say(`${c.label} is connected${as ? ` as ${as}` : ''}. ${looked ? `agentmash last looked at it ${looked}.` : 'agentmash has not looked at it yet and will as you work.'}`);
    if (typeof c.trouble?.message === 'string') say(dim(c.trouble.message));
    if (Date.now() - Date.parse(c.elsewhere_since ?? '') > ELSEWHERE_MS) {
      say(`Your sessions use another Claude account or address than the one ${c.label} was connected with, so no notes are read in them. To use this one, ask your agent there to disconnect ${c.label} and connect it again.`);
    }
  }
  const waiting = whatWaits(waits);
  if (waiting) {
    say();
    say(`${waiting[0].toUpperCase()}${waiting.slice(1)} from your meetings ${items.length === 1 ? 'waits' : 'wait'} for your yes. Look at them with npx agentmash meetings review, or ask your agent.`);
  }
  say();
}

// ── connect ─────────────────────────────────────────────────────────────────

/**
 * Whether Claude Code is signed in here, by its own word and nothing else of
 * its answer, which names the account. AGENTMASH_MEETINGS_CLAUDE_CMD, a JSON
 * array of strings, stands in for `claude` in the tests.
 */
export function claudeSignedIn({ limitMs = CLAUDE_MS, env = process.env } = {}) {
  let command = ['claude'];
  if (env.AGENTMASH_MEETINGS_CLAUDE_CMD) command = JSON.parse(env.AGENTMASH_MEETINGS_CLAUDE_CMD);
  // as the pass runs it: with our own hooks off, and in no project
  const childEnv = { ...env, AGENTMASH_DISABLE: '1' };
  delete childEnv.CLAUDE_PROJECT_DIR;
  return new Promise((resolve) => {
    let text = '';
    const child = spawn(command[0], [...command.slice(1), 'auth', 'status'], {
      cwd: os.tmpdir(),
      env: childEnv,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve(false);
    }, limitMs);
    child.stdout.on('data', (chunk) => (text += chunk));
    child.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(text)?.loggedIn === true);
      } catch {
        resolve(false);
      }
    });
  });
}

/**
 * Whether Claude Code answers all the same. `claude auth status` is not in an
 * older one, and says no in some shells where a run works, so one very short
 * question settles it, asked as a pass asks. At its limit, or without the
 * model, it is signed in too, and a pass says that where it matters.
 */
async function claudeAnswers(m) {
  const [{ startRun, readRun }, { readerCommand, readerModel }] = [await m.observe(), await m.pick()];
  if (!startRun || !readRun) return false;
  const run = startRun(readerCommand({ system: 'Answer with one word.' }), 'Say yes.', { limitMs: CLAUDE_ANSWER_MS });
  const read = readRun(await run.done, { asked: readerModel() });
  return Boolean((typeof read.out?.result === 'string' && read.out.result) || (read.hold && !read.unstarted) || read.model);
}

/**
 * This shell's environment as a session of Claude Code has it: with the `env`
 * of the person's own settings laid over it. A pass runs in a session's.
 */
function sessionEnv() {
  try {
    const { env } = JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json'), 'utf8'));
    return { ...process.env, ...env };
  } catch {
    return process.env; // no settings, or none that Claude Code can read either
  }
}

/**
 * What the person is told before anything is opened, in two sentences, and in
 * a third where variables (`names`) choose the account or the address: a
 * project may have set them, and then they are not the person's own.
 */
export const whatHappens = (label, names = []) => [
  `A model reads your ${label} meeting notes on this machine, under your own Claude account.`,
  ...(names.length ? [`Claude Code here uses the account or address set in ${names.join(', ').replace(/, (?=[^,]*$)/, ' and ')}, and your notes go to that one.`] : []),
  'Nothing goes to agentmash or your team until you say yes to it.',
];

/** The person's yes at their own terminal: true, false, or null when nothing was typed in time. */
async function askedAt(terminal, told, label) {
  try {
    terminal.say(`\n  ${told.join('\n  ')}\n\n  Type yes and press enter to connect ${label}, or anything else to leave it: `);
    const typed = await terminal.line(ASK_MS);
    return typed === null ? null : /^\s*(?:y|yes)\s*$/i.test(typed);
  } finally {
    terminal.close();
  }
}

/**
 * Stops where the server has nowhere to keep what a meeting decided: no pass would read a note, and nothing would ever
 * wait for a yes. It is asked with this machine's sign-in and for no place, and one that cannot be reached stops nobody.
 */
async function mustKeepDecisions(m, lib, { url, token }) {
  const { DECISION_WORDS, hasNoRoutes } = await m.decided();
  const res = await lib.httpStatus('GET', `${url}/api/v1/lobby/decisions`, { user: token, timeoutMs: SERVER_MS });
  if (res && hasNoRoutes({ reason: 'http_error', status: res.status, code: res.json?.code })) throw new Failure(`${DECISION_WORDS.none} Nothing was opened or stored.`);
}

/** Troubles of the moment: the sign-in itself went well, and the next pass will try again. */
const PASSING = new Set(['busy', 'slow', 'unreachable', 'not_json']);

/**
 * This machine's sign-in to agentmash, with hooks that know of meetings: a pass is started by those a login installs.
 * What is missing is put right first where the person is there to do it (`setUp`), and said to an agent. The sign-in
 * prints a code to type, so the person has to be the one who reads what is printed (`shown`): an agent that sets no
 * marker of its own still takes that for itself, with the person's terminal behind it.
 */
async function readyHere(m, lib, { terminal, setUp, shown }) {
  const hooks = path.join(path.dirname(m.meetingsPaths().dir), 'hooks', 'meetings.mjs');
  const missing = () => (!lib.readUserLogin() ? 'login' : !fs.existsSync(hooks) ? 'hooks' : null);
  if (missing() && setUp && shown && !agentShell()) {
    const person = terminal();
    person?.close();
    if (person) {
      say();
      say(missing() === 'login' ? 'This machine is not signed in to agentmash yet, so that comes first.' : "agentmash's hooks on this machine are from before it could read meetings, so they are brought up to date first.");
      await setUp({ signIn: missing() === 'login' });
    }
  }
  const still = missing();
  if (still === 'login') throw new Failure('Sign this machine in to agentmash first, with npx agentmash@latest login.');
  if (still === 'hooks') throw new Failure("agentmash's hooks on this machine are from before it could read meetings. Run npx agentmash@latest login once, then connect again.");
  return lib.readUserLogin();
}

/** Whether there is no space and no repository a decision could go to, by the server's word: one that does not say is no reason to worry anybody. */
async function nowhereToGo(lib, { url, token }) {
  const [spaces, repos] = await Promise.all(
    ['spaces', 'spaces/repos'].map((what) => lib.httpStatus('GET', `${url}/api/v1/lobby/${what}`, { user: token, timeoutMs: SERVER_MS }))
  );
  if (!Array.isArray(spaces?.json?.spaces) || !Array.isArray(repos?.json?.repos)) return false;
  return spaces.json.spaces.length === 0 && !repos.json.repos.some((r) => r?.you_open && r.room_ref && !r.in_space);
}

async function connect(m, args, { openBrowser, terminal, setUp, shown }) {
  const { provider } = args;
  const { label } = m.NOTE_TAKERS[provider];
  const lib = await m.lib();
  const login = await readyHere(m, lib, { terminal, setUp, shown });
  const already = m.connections().find((c) => c.provider === provider && c.signed_in);
  if (already) {
    const as = accountOf(already.account);
    say();
    say(`${label} is connected already${as ? `, as ${as}` : ''}. To use another account, run npx agentmash meetings disconnect ${provider} first.`);
    return say();
  }
  await mustKeepDecisions(m, lib, login);
  if (!(await claudeSignedIn()) && !(await claudeAnswers(m))) {
    throw new Failure('Reading meetings needs Claude Code, signed in on this machine. Run claude, sign in, then connect again. Nothing was opened or stored.');
  }

  const env = sessionEnv();
  if (!args.yes) {
    const told = whatHappens(label, m.claudeOf(env).names);
    const person = agentShell() ? null : terminal();
    if (!person) {
      say();
      for (const line of told) say(line);
      say();
      say(`Nothing was opened yet. Ask the person whether they want this, and after their yes run: npx agentmash meetings connect ${provider} --yes`);
      say();
      process.exitCode = 1;
      return;
    }
    const answer = await askedAt(person, told, label);
    if (answer !== true) throw new Failure(answer === null ? `Nobody answered, so ${label} was not connected.` : `${label} was not connected.`);
  }

  const saved = await m.signIn({
    provider,
    open(url) {
      say();
      say(args.noOpen ? `Open this address in your browser and say yes to ${label} there:` : `Say yes to ${label} in your browser. If no page opened, this is its address:`);
      say(url);
      if (!args.noOpen) openBrowser(url);
    },
  });

  // the notes are looked for once with the new sign-in, before it is kept: a plan or an admin says no only here
  let account = null;
  let ended = 0;
  let trouble = null;
  // a short access token is renewed in these calls already, and then the tokens from before are spent
  const store = m.memoryStore(saved);
  const now = () => store.read() ?? saved;
  const notes = m.openProvider(provider, { store });
  try {
    account = await notes.account();
    ended = (await notes.endedSince(Date.now() - FIRST_LOOK_MS)).length;
  } catch (err) {
    if (!PASSING.has(err?.code)) {
      await m.revokeSignIn(now());
      throw err;
    }
    trouble = err.message;
  }
  await notes.close();
  await m.saveSignIn(provider, now(), { account, claude: m.claudeKeys(env) });

  const as = accountOf(account);
  say();
  say(`${green('✓')} ${label} is connected${as ? ` as ${as}` : ''}.`);
  if (trouble) say(`${trouble} The sign-in is kept, and agentmash tries again as you work.`);
  // "finished" and not "ended": where nobody says when a meeting ended, one that began lately is left for later
  else if (ended === 0) say('There is no finished meeting from the last 48 hours to read yet. agentmash looks for new ones as you work.');
  else say(`${ended === 1 ? 'One finished meeting' : `${ended} finished meetings`} from the last 48 hours can be read. agentmash does that as you work, and asks you about what was decided.`);
  if (await nowhereToGo(lib, login)) say(`A decision goes to a repository or a space of yours, and there is none on agentmash yet: connect one at ${login.url}/install.`);
  say();
}

// ── disconnect ──────────────────────────────────────────────────────────────

const gone = ({ label, ended }) =>
  ended
    ? `${label} is disconnected: the sign-in has ended, and nothing of it is left on this machine.`
    : `${label} is disconnected, and nothing of it is left on this machine. ${label} did not confirm that the sign-in has ended, so remove agentmash in its settings too.`;

async function disconnect(m, args) {
  const done = args.provider ? [await m.disconnect(args.provider)].filter(Boolean) : await m.disconnectAll();
  say();
  if (done.length === 0) say(args.provider ? `${m.NOTE_TAKERS[args.provider].label} is not connected.` : 'No note-taker is connected.');
  for (const one of done) say(`${green('✓')} ${gone(one)}`);
  say();
}

/**
 * Disconnects every note-taker, for `npx agentmash logout`: a sign-in nobody
 * is there to use or renew any more has no business on the disk. Resolves with
 * a sentence for each that was connected. Never throws.
 */
export async function endMeetings({ hookDir }) {
  try {
    return (await (await load(hookDir)).disconnectAll()).map(gone);
  } catch {
    return [];
  }
}

// ── the command ─────────────────────────────────────────────────────────────

/**
 * `npx agentmash meetings …`. `hookDir` is where the hook scripts are,
 * `openBrowser(url)` opens a page for the person, and `terminal()` is their own
 * terminal, or null when there is none. `setUp({ signIn })` signs this machine in
 * to agentmash and installs its hooks, or installs those alone. `roomOf` and
 * `person` are for review: this checkout's room, and this machine's sign-in alone.
 */
export async function cmdMeetings(argv, { hookDir, openBrowser = () => {}, terminal = ownTerminal, setUp, shown = Boolean(process.stdout.isTTY), roomOf, person }) {
  // it reads its own arguments, and has questions and errors of its own
  if (argv[0] === 'review') return (await import('./meetings_review.mjs')).cmdReview(argv.slice(1), { hookDir, roomOf, person, terminal });
  try {
    const args = parseMeetingsArgs(argv);
    if (args.help) return console.log(USAGE);
    const m = await load(hookDir);
    if (args.action === 'connect') await connect(m, args, { openBrowser, terminal, setUp, shown });
    else if (args.action === 'disconnect') await disconnect(m, args);
    else await status(m, args);
  } catch (err) {
    // an error of ours is a sentence for the person; anything else is a fault, and is shown as one
    if (!(err instanceof Failure || err instanceof UsageError || err?.name === 'MeetingsError')) throw err;
    console.error(`\n  ${red('✗')} ${err.message}`);
    console.error(err instanceof UsageError ? USAGE : '');
    process.exitCode = 1;
  }
}
