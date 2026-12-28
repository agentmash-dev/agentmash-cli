// `npx agentmash context`: the files you share with your teammates' agents, and those they share with you, from the
// terminal. An agent has the same in two tools, share_context and shared_context (hooks/mcp_server.mjs); what a file
// becomes, what you are asked and the requests are the same code (hooks/mcp_context.mjs).
//
//   npx agentmash context                                       what was shared with you and by you here
//   npx agentmash context share <file> --to alim,dias|everyone [--about "one sentence"] [--space <name>]
//   npx agentmash context read <id>
//   npx agentmash context take-back <id>
//   npx agentmash context mute <login>                          and unmute
//
// share and take-back are the person's own yes, as accepting a teammate's request is (inbox.mjs): refused in an
// agent's shell, and asked once at the person's own terminal, after they see what goes and to whom. mute and unmute
// are the person's own switch, which the cabinet's settings show, so an agent may turn it for them when they ask.
// read gives the text inside the wrapper an agent reads it in, since a shell no marker names may still be an agent's.

import { UsageError, agentShell, call, clean, colours, confirmedAtTerminal, fail, guarded, ownTerminal, printable, trouble } from './inbox.mjs';

const LOGIN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/;
/** Rows of a list, those with you and by you together. */
const LISTED = 100;

const USAGE = `
  npx agentmash context [--repo <path>]
      what was shared with you and by you in this repository's project, and how far it got
  npx agentmash context share <file> --to alim,dias [--about "one sentence"] [--space <name>]
      give a text file to your teammates' agents. you see what goes and to whom, and say yes at your terminal
        --to        logins or names with commas between them, or everyone (a new version goes to the same people without it)
        --about     what it holds, for their agents to read first (default: its first line)
        --space     only when this repository is in more than one
  npx agentmash context read <id>
      the whole text of one, and whose it is
  npx agentmash context take-back <id>
      take back one you shared, or one a teammate sent to everyone in a space you manage, from any folder: their agents
      hear nothing more of it, and one that has read it keeps what it read
  npx agentmash context mute <login>    and    npx agentmash context unmute <login>
      your agents are told nothing of that person's files, which stay in your list

  share and take-back run in your own terminal, never in an agent's
`;

const { c, e } = colours;
const say = (line = '') => console.error(line);

const VALUES = { '--to': 'to', '--about': 'about', '--space': 'space', '--repo': 'repo' };

/** The words after `context`: { _, to?, about?, space?, repo?, help? }. Throws a UsageError. */
export function parseContextArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    const eq = word.startsWith('--') ? word.indexOf('=') : -1;
    const flag = eq > 2 ? word.slice(0, eq) : word;
    if (flag === '--help' || flag === '-h') out.help = true;
    else if (Object.hasOwn(VALUES, flag)) {
      const value = eq > 2 ? word.slice(eq + 1) : argv[++i];
      if (value === undefined || (eq <= 2 && value.startsWith('--'))) throw new UsageError(`${flag} needs a value`);
      if (Object.hasOwn(out, VALUES[flag])) throw new UsageError(`${flag} is given twice`);
      out[VALUES[flag]] = value;
    } else if (word.startsWith('--')) throw new UsageError(`unknown option ${flag}`);
    else out._.push(word);
  }
  return out;
}

/** The one word after an action, and nothing after it. */
function only(args, what) {
  const [action, value, extra] = args._;
  if (!value) throw new UsageError(`say which: npx agentmash context ${action} ${what}`);
  if (extra !== undefined) {
    // PowerShell takes alim,dias for a list and hands its items over as words of their own
    throw new UsageError(`unexpected ${JSON.stringify(extra)}${args.to === undefined ? '' : ': put several names in quotes, --to "alim,dias"'}`);
  }
  return value;
}

/**
 * The room and what asks its server, as mcp_context.mjs's functions take them: `{ room, ask }`. `anywhere` is for what
 * needs no repository: where there is no room of the person's, `room` is this machine's sign-in, with '' for its ref.
 */
export async function connected(args, ctx, { anywhere = false } = {}) {
  let room = await ctx.roomOf(args.repo);
  if (anywhere && !room?.ref) room = ctx.person();
  if (room?.problem) fail(room.problem);
  if (!room?.server || !(room.ref || anywhere) || !room.token) fail('could not tell which room this checkout reports to. npx agentmash doctor says why');
  const ask = async (method, pathAndQuery, body) => {
    const res = await call(room, method, pathAndQuery, body);
    if (res.status >= 200 && res.status < 300 && res.json !== null) return { ok: true, data: res.json };
    const code = typeof res.json?.code === 'string' ? res.json.code : '';
    return { ok: false, reason: res.status === 0 ? 'unreachable' : 'http_error', status: res.status, code, body: res.json, res };
  };
  return { room, ask };
}

/**
 * Ends the command over what came to nothing: a sentence, the spaces there are, or an answer that failed. `shared` is
 * mcp_context.mjs, or mcp_decisions.mjs for meetings_review.mjs, with the words of what this is about.
 */
export function failOver({ said, which, notOne, failure }, { shared, room, nothing = '' }) {
  const names = (spaces) => shared.listed(spaces.map((s) => shared.quoted(s.name, 60)));
  if (said) fail(`${clean(said)}${nothing}`);
  if (which) fail(`this repository is in ${which.length} spaces, ${names(which)}: name one with --space.${nothing}`);
  if (notOne) fail(`${notOne.length ? `this repository is not in that space. it is in ${names(notOne)}.` : 'this repository is in no space.'}${nothing}`);
  if (shared.hasNoRoutes(failure)) fail(shared.NO_ROUTES);
  fail(`${trouble(failure.res, room)}${nothing && `.${nothing}`}`);
}

/**
 * Asks the person at their own terminal whether to do what `review` says, and does it once they typed the code: the
 * answer of the server. `words` are what yes and no do, and `nothing` what is said when nothing was done.
 */
async function withYes({ make, words, nothing, args, ctx, shared, anywhere = false }) {
  const marker = agentShell();
  if (marker) {
    fail(
      `this asks you, in your own terminal, and this shell is an agent's (${marker}).${nothing} ` +
        'an agent has a tool for it, share_context, which asks you too: tell it what to share and with whom'
    );
  }
  const terminal = (ctx.terminal ?? ownTerminal)();
  if (!terminal) fail(`there is no terminal of yours here to say yes at.${nothing} run it in your own terminal (in Git Bash's own window: winpty npx agentmash context …)`);
  let asked = false;
  try {
    const { room, ask } = await connected(args, ctx, { anywhere });
    const made = await make({ room, ask });
    if (!made.review) failOver(made, { shared, room, nothing });
    const { review } = made;
    if (review.stub) say(`\n  ${e.yellow(shared.CONTEXT_WORDS.stub)}`);
    asked = true;
    const said = await confirmedAtTerminal(null, terminal, { words: { question: review.message, ...words } });
    if (said === 'none') fail(`no answer at your terminal in time.${nothing}`);
    if (said !== 'yes') fail(`that was not the code.${nothing}`);
    const answer = await shared.carryOut(ask, review);
    if (answer.ok) return { review, data: answer.data };
    if (answer.code === 'context_changed') fail(`what you share here changed while you read.${nothing} run it again to see it as it is now`);
    if (answer.status >= 400 && answer.status < 500) return failOver({ failure: answer }, { shared, room, nothing });
    return fail(`${trouble(answer.res, room)}\n        it is not known whether it arrived. npx agentmash context lists what you share`);
  } finally {
    // confirmedAtTerminal closes it itself
    if (!asked) terminal.close();
  }
}

const NOTHING_SENT = ' Nothing was sent.';

async function share(args, ctx, shared) {
  const file = only(args, '<file> --to <names>');
  const to = args.to?.split(',').map((name) => name.trim()).filter(Boolean);
  if (to && to.length === 0) throw new UsageError('--to takes logins or names with commas between them, or everyone');
  const input = { file, to, ...(args.about === undefined ? {} : { about: args.about }), ...(args.space === undefined ? {} : { space: args.space }) };
  const { data } = await withYes({
    make: ({ room, ask }) => shared.reviewShare(ask, { room: room.ref, folders: [process.cwd()], root: room.root ?? null, input }),
    words: { yes: 'send it', no: 'send nothing' },
    nothing: NOTHING_SENT,
    args,
    ctx,
    shared,
  });
  const { share: sent, place, masked } = data;
  const who = sent.to === 'everyone' ? 'everyone' : shared.listed(sent.to.map(clean));
  console.log(`\n  ${c.green('✓')} ${c.bold(shared.quoted(sent.title, 80))}, version ${sent.version}, is shared with ${who} in ${shared.quoted(place?.name, 60)}`);
  if (masked > 0) console.log(`  ${c.dim('·')} the server masked ${masked} more ${masked === 1 ? 'secret' : 'secrets'} in it`);
  console.log(`  ${c.dim('·')} their agents are told of it as they work. how far it got: ${c.bold('npx agentmash context')}`);
  console.log(`  ${c.dim('·')} take it back: ${c.bold(`npx agentmash context take-back ${clean(sent.id)}`)}\n`);
}

async function takeBack(args, ctx, shared) {
  const id = only(args, '<id>');
  const { review } = await withYes({
    make: ({ room, ask }) => shared.reviewTakeBack(ask, { room: room.ref, id, space: args.space }),
    words: { yes: 'take it back', no: 'leave it' },
    nothing: ' Nothing was taken back.',
    anywhere: true,
    args,
    ctx,
    shared,
  });
  console.log(`\n  ${c.green('✓')} ${c.bold(shared.quoted(review.title, 80))} is taken back from ${clean(review.people)}\n`);
}

async function list(args, ctx, shared) {
  if (args._.length > 1) throw new UsageError(`unexpected ${JSON.stringify(args._[1])}`);
  const { room, ask } = await connected(args, ctx);
  const here = await shared.sharedHere(ask, { room: room.ref }, { max: LISTED, withMuted: true });
  if (here.failure) failOver(here, { shared, room });
  console.log(`\n${c.bold('agentmash context')}  ${c.dim(clean(here.place?.name ?? room.repo ?? room.ref))}\n`);
  if (here.stub) console.log(`  ${c.yellow(shared.CONTEXT_WORDS.stub)}\n`);
  if (here.received.length === 0) console.log('  Nothing was shared with you here yet.');
  else console.log(`  ${c.bold('shared with you')}`);
  for (const row of here.received) {
    const muted = row.muted ? ` · you muted ${clean(row.sender)}` : '';
    const back = row.taken_back_at === undefined ? '' : ` · ${shared.takenBackWords(row.taken_back_at)}`;
    console.log(`  ${c.cyan(clean(row.id))}  ${c.bold(shared.quoted(row.title, 80))}, version ${row.version}, from ${clean(row.sender)} · ${shared.dayWords(row.at)}${muted}${back}`);
    if (row.summary) console.log(`      ${shared.quoted(row.summary, 240)}`);
  }
  console.log('');
  if (here.sent.length === 0) console.log('  You have shared nothing here yet.');
  else console.log(`  ${c.bold('shared by you')}`);
  for (const row of here.sent) {
    const to = row.to === 'everyone' ? ', to everyone' : row.to.length === 0 ? '' : `, to ${shared.listed(row.to.map(clean))}`;
    console.log(`  ${c.cyan(clean(row.id))}  ${c.bold(shared.quoted(row.title, 80))}, version ${row.version}${to} · ${shared.dayWords(row.at)}`);
    console.log(`      ${clean(shared.progressWords(row))}`);
  }
  if (here.more) console.log(c.dim('\n  there are more, and the cabinet has them all'));
  if (here.left.length > 0) {
    console.log(`\n  ${c.bold('still shared by you, somewhere you are no longer in')}`);
    for (const row of here.left) console.log(`  ${c.cyan(clean(row.id))}  ${c.bold(shared.quoted(row.title, 80))}, version ${row.version} · ${shared.dayWords(row.at)}`);
    console.log(c.dim('  take one back: npx agentmash context take-back <id>'));
  }
  console.log(c.dim('\n  read one: npx agentmash context read <id>   share one: npx agentmash context share <file> --to <names>\n'));
}

async function read(args, ctx, shared) {
  const id = only(args, '<id>');
  const { room, ask } = await connected(args, ctx);
  const found = await shared.readShared(ask, id);
  if (!found.wrapped) failOver(found, { shared, room });
  if (found.stub) say(`\n  ${e.yellow(shared.CONTEXT_WORDS.stub)}\n`);
  console.log(printable(found.wrapped));
}

const setMuted = (muted) => async (args, ctx, shared) => {
  const login = only(args, '<login>').replace(/^@/, '').toLowerCase();
  if (!LOGIN.test(login)) throw new UsageError(`${JSON.stringify(login)} is not a GitHub login`);
  const { room, ask } = await connected(args, ctx);
  const answer = await ask('PUT', `${shared.SHARED_CONTEXT}/mutes/${login}`, { muted });
  if (!answer.ok) failOver({ failure: answer }, { shared, room });
  if (answer.data.source === 'stub') console.log(`\n  ${c.yellow(shared.CONTEXT_WORDS.stub)}`);
  const done = muted
    ? `you muted ${c.bold(login)}: your agents are told nothing of their files, which stay in your list ${c.dim(`(undo: npx agentmash context unmute ${login})`)}`
    : `${c.bold(login)} is no longer muted: your agents are told of their files again`;
  console.log(`\n  ${c.green('✓')} ${done}\n`);
};

const ACTIONS = { list, share, read, 'take-back': takeBack, mute: setMuted(true), unmute: setMuted(false) };

/**
 * `npx agentmash context …`, given the words after `context`. `ctx.roomOf(repo)` finds this checkout's room and this
 * machine's sign-in, `ctx.person()` the sign-in alone, and `ctx.shared()` loads hooks/mcp_context.mjs, both in agentmash.mjs.
 */
export function cmdContext(argv, ctx) {
  return guarded(USAGE, async () => {
    const args = parseContextArgs(argv);
    if (args.help) {
      console.log(USAGE);
      return;
    }
    const [action = 'list'] = args._;
    if (!Object.hasOwn(ACTIONS, action)) throw new UsageError(`unknown: npx agentmash context ${JSON.stringify(action)}`);
    if (action !== 'share' && (args.to !== undefined || args.about !== undefined)) throw new UsageError('--to and --about are for npx agentmash context share');
    await ACTIONS[action](args, ctx, await ctx.shared());
  });
}
