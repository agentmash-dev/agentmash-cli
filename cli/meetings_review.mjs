// `npx agentmash meetings review`: what your meetings decided and waits for your yes, in your own terminal. An agent has
// the same in its tool review_decisions (hooks/mcp_server.mjs); what an item becomes, what you are asked and the request
// are the same code (hooks/mcp_decisions.mjs).
//
//   npx agentmash meetings review                                  look at each item, and answer them in one go
//   npx agentmash meetings review --cancel D-14
//   npx agentmash meetings review --reopen D-9 [--replacement keep|cancel]
//
// Every item is shown on its own first, to save, drop, change or leave. Then one question holds all that was chosen,
// and only the code typed after it does anything. Refused in an agent's shell: this is the person's own yes.

import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { connected, failOver } from './context.mjs';
import { UsageError, agentShell, colours, confirmedAtTerminal, fail, guarded, ownTerminal, printable, trouble } from './inbox.mjs';

/** How long an item may be read before the command gives up on an answer. */
const READING_MS = 10 * 60_000;

const USAGE = `
  npx agentmash meetings review
      what your meetings decided and waits for your yes: save, drop or change each, and say yes once for all of it
  npx agentmash meetings review --cancel D-14
      cancel a decision, for everybody who sees it
  npx agentmash meetings review --reopen D-9 [--replacement keep|cancel]
      make a cancelled one hold again, and say what becomes of the one that took its place
        --repo      the repository a decision is of (default: this one)

  this runs in your own terminal, never in an agent's
`;

const { c, e } = colours;
const VALUES = { '--cancel': 'cancel', '--reopen': 'reopen', '--replacement': 'replacement', '--repo': 'repo' };

/** The words after `meetings review`: { cancel?, reopen?, replacement?, repo?, help? }. Throws a UsageError. */
export function parseReviewArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    const eq = word.startsWith('--') ? word.indexOf('=') : -1;
    const flag = eq > 2 ? word.slice(0, eq) : word;
    if (flag === '--help' || flag === '-h') out.help = true;
    else if (Object.hasOwn(VALUES, flag)) {
      const value = eq > 2 ? word.slice(eq + 1) : argv[++i];
      if (!value || (eq <= 2 && value.startsWith('--'))) throw new UsageError(`${flag} needs a value`);
      if (Object.hasOwn(out, VALUES[flag])) throw new UsageError(`${flag} is given twice`);
      out[VALUES[flag]] = value;
    } else throw new UsageError(`unexpected ${JSON.stringify(word)}`);
  }
  if (out.cancel && out.reopen) throw new UsageError('cancel one or reopen one, not both at once');
  if (out.replacement && !out.reopen) throw new UsageError('--replacement goes with --reopen');
  if (out.replacement && !['keep', 'cancel'].includes(out.replacement)) throw new UsageError('--replacement is keep or cancel');
  return out;
}

/** What the code does, and what anything else does, for each kind of review. */
const CODE_WORDS = {
  save: { yes: 'save them', no: 'save nothing' },
  drop: { yes: 'drop them', no: 'leave them' },
  cancel: { yes: 'cancel it', no: 'leave it' },
  reopen: { yes: 'reopen it', no: 'leave it' },
};

/** The way that is left where the decision that took its place cannot be cancelled for the one that comes back. */
const KEEP_BOTH = 'Both can hold: run it with --replacement keep.';

const names = (typed) => typed.split(',').map((name) => name.trim()).filter(Boolean);

/** A decision tool's sentence that asks the agent to ask somebody, as the person themselves reads it. */
const toldThem = (decided, one) =>
  one.unnamed ? `${decided.quoted(one.title, 80)} is a next step, and ${one.unnamed.why}: change it, and name one of ${decided.listed(one.unnamed.people)}.` : one.line;

/**
 * Shows the items that wait one by one and takes an answer to each: `{ yes, drop }`, as review_decisions takes them, or
 * null when nobody typed any more. Nothing is asked of the server but what the places hold.
 */
async function chosen(waits, { terminal, decided, look }) {
  const picked = { yes: [], drop: [] };
  for (const [index, first] of waits.items.entries()) {
    terminal.say(`\n  ${index + 1} of ${waits.items.length}\n`);
    let one = first;
    let change = {};
    for (let answered = false; !answered; ) {
      terminal.say(`  ${printable(toldThem(decided, one))}\n`);
      const can = [...(one.can === 'save' ? ['s to save it'] : []), 'd to drop it', ...(one.can === 'drop' ? [] : ['c to change it'])];
      terminal.say(`\n  ${can.join(', ')}, or enter to leave it for later: `);
      const typed = await terminal.line(READING_MS);
      if (typed === null) return null;
      const word = typed.trim().toLowerCase()[0] ?? 'l';
      if (word === 's' && one.can === 'save') picked.yes.push({ item: one.item, ...change });
      else if (word === 'd') picked.drop.push(one.item);
      else if (word === 'c' && one.can !== 'drop') {
        const next = {};
        const whom = one.kind === 'next_step' ? 'whose task it is' : 'who it is for, with commas between them, or everyone';
        for (const [key, asks] of [['title', 'a new title'], ['text', 'a new text'], ['to', whom]]) {
          terminal.say(`  ${asks}, or enter to keep it: `);
          const words = await terminal.line(READING_MS);
          if (words === null) return null;
          if (words.trim()) next[key] = key === 'to' ? names(words) : words.trim();
        }
        // a change is on top of the one before it, and one that cannot be saved is said and not kept
        const seen = await look(one.item, { ...change, ...next });
        terminal.say('\n');
        if (seen.can === 'save') change = { ...change, ...next };
        else if (one.can === 'save') terminal.say(`  ${printable(seen.line)} It is left as it was.\n\n`);
        if (seen.can === 'save' || one.can !== 'save') one = seen;
        continue;
      } else if (word !== 'l') continue;
      answered = true;
    }
  }
  return picked;
}

/** The whole of one review: the question, the code and what came of it, said. Ends the command where it was no yes. Its `items` and `rest` say what is left. */
async function answered({ decided, meetings, room, ask, terminal, make }, kind) {
  const nothing = () => ` ${decided.DECISION_QUESTIONS[kind].nothing}`;
  const came = await decided.decide(ask, meetings, {
    make,
    async asked(review, changed) {
      kind = review.kind;
      const typed = await confirmedAtTerminal(null, terminal, { words: { question: `${changed}${review.message}`, ...CODE_WORDS[review.kind] } });
      return { yes: typed === 'yes', typed };
    },
  });
  const { made, answer, done, review } = came;
  if (made?.settled) {
    // a teammate saved it while this person was reading
    console.log(`\n  ${c.green('✓')} ${printable(made.said)}\n`);
    return made.settled;
  }
  if (made?.keep) fail(`${made.instead} ${KEEP_BOTH}${nothing()}`);
  if (made?.instead) fail(`${made.instead} Say whether that one stays (--replacement keep) or goes (--replacement cancel).${nothing()}`);
  if (made) failOver(made, { shared: decided, room, nothing: nothing() });
  if (answer) fail(answer.typed === 'none' ? `no answer at your terminal in time.${nothing()}` : `that was not the code.${nothing()}`);
  if (came.restless) fail(`what was decided changed each time you were asked.${nothing()}`);
  if (came.failure) {
    const { status } = came.failure;
    const way = decided.missedByReopening(review, came.failure) ? ` ${KEEP_BOTH}` : '';
    if (status >= 400 && status < 500) failOver(came, { shared: decided, room, nothing: `${nothing()}${way}` });
    fail(`${trouble(came.failure.res, room)}\n        ${decided.DECISION_QUESTIONS[kind].unsure}`);
  }
  const lines = printable(decided.renderDone(review, done, { agent: false })).split('\n');
  console.log(`\n  ${c.green('✓')} ${lines.join('\n    ')}\n`);
  return review;
}

async function review(args, ctx) {
  const marker = agentShell();
  if (marker) {
    fail(
      `this asks you, in your own terminal, and this shell is an agent's (${marker}). Nothing was done. ` +
        'an agent has a tool for it, review_decisions, which asks you too: tell it what to save, drop or change'
    );
  }
  const own = (ctx.terminal ?? ownTerminal)();
  if (!own) fail("there is no terminal of yours here to say yes at. Nothing was done. run it in your own terminal (in Git Bash's own window: winpty npx agentmash meetings review)");
  // it is asked at more than once, so what closes it after a question must not
  const terminal = { say: own.say, line: own.line, close: () => {} };
  try {
    const load = (file) => import(pathToFileURL(path.join(ctx.hookDir, file)).href);
    const [decided, meetings] = await Promise.all([load('mcp_decisions.mjs'), load('meetings.mjs')]);
    const kind = args.cancel ? 'cancel' : args.reopen ? 'reopen' : 'save';
    // items know their own places, so a folder of no room is as good as one; a decision's id needs the room
    const { room, ask } = await connected(args, ctx, { anywhere: kind === 'save' });
    const all = { decided, meetings, room, ask, terminal };
    if (kind !== 'save') {
      await answered({ ...all, make: () => decided.reviewChange(ask, { room: room.ref, kind, id: args[kind], replacement: args.replacement }) }, kind);
      return;
    }

    const where = { room: room.ref || null, everywhere: true };
    const waits = await decided.whatWaits(ask, meetings, where);
    if (waits.failure) failOver(waits, { shared: decided, room });
    if (waits.items.length === 0) {
      const connect = meetings.connections().length === 0 ? ` No note-taker is connected on this machine: ${c.bold('npx agentmash meetings connect granola')} or ${c.bold('wispr')}` : '';
      console.log(`\n  Nothing waits for your yes.${connect}\n`);
      return;
    }
    if (waits.stub) terminal.say(`\n  ${e.yellow(decided.DECISION_WORDS.stub)}\n`);
    const look = (id, change) => {
      const { items } = meetings.waiting();
      const item = items.find((one) => one.item === id);
      return item ? decided.lookAt(ask, item, change, { ...where, items }) : { item: id, line: 'It was answered somewhere else meanwhile.', can: 'drop' };
    };
    let input = await chosen(waits, { terminal, decided, look });
    if (!input) fail(`no answer at your terminal in time. ${decided.DECISION_QUESTIONS.save.nothing}`);
    if (input.yes.length + input.drop.length === 0) {
      console.log('\n  Nothing was changed: it all goes on waiting.\n');
      return;
    }
    // what one question could not show is asked in the next, until all they chose is answered
    for (;;) {
      const done = await answered({ ...all, make: (refused) => decided.reviewItems(ask, meetings, { ...where, input, refused }) }, 'save');
      const gone = new Set([...done.items.save, ...done.items.drop]);
      input = { yes: input.yes.filter((one) => !gone.has(one.item)), drop: input.drop.filter((id) => !gone.has(id)) };
      if (done.rest === 0 || done.stub) return;
    }
  } finally {
    own.close();
  }
}

/**
 * `npx agentmash meetings review …`, given the words after `review`. `ctx` is cmdContext's roomOf and person, `hookDir`,
 * where the hooks of this CLI are, and in tests the terminal.
 */
export function cmdReview(argv, ctx) {
  return guarded(USAGE, async () => {
    const args = parseReviewArgs(argv);
    if (args.help) console.log(USAGE);
    else await review(args, ctx);
  });
}
