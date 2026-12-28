#!/usr/bin/env node
// Asks a model about the twelve invented notes as a pass over meetings asks
// it, and holds the answers against the bar (meetings_score.mjs).
//
//   node hooks/test/meetings_measure.mjs [--model claude-haiku-5-5]... [--runs 3]
//       how many runs that is and about how many tokens. Nothing is asked.
//   ... --run --out answers.json
//       asks, with the person's own `claude` and on their account, one note at
//       a time. Answers are kept after each, and the same line goes on from
//       them after a limit or a failure.
//   node hooks/test/meetings_measure.mjs --score answers.json
//       scores kept answers again. Nothing is asked.
//
// It ends with 0 when every model passes, 1 when one does not or is not done,
// and 2 when it was not started rightly.

import crypto from 'node:crypto';
import fs from 'node:fs';
import * as observe from '../observe.mjs';
import { PICK_PROMPT, PICK_SCHEMA, readerCommand } from '../meetings_pick.mjs';
import { askFor, carefulAnswer, readSet, report } from './meetings_score.mjs';

/** As long as a pass gives a run (meetings_worker.mjs, RUN_MS). */
const RUN_MS = 100_000;

function wrong(why) {
  console.error(why);
  process.exit(2);
}

function argsOf(argv) {
  const args = { models: [], runs: 3, run: false, out: null, score: null };
  for (let i = 0; i < argv.length; i++) {
    const value = () => argv[++i] ?? wrong(`${argv[i - 1]} needs a value.`);
    if (argv[i] === '--model') args.models.push(value());
    else if (argv[i] === '--runs') args.runs = Number(value());
    else if (argv[i] === '--run') args.run = true;
    else if (argv[i] === '--out') args.out = value();
    else if (argv[i] === '--score') args.score = value();
    else wrong(`There is no ${argv[i]} here.`);
  }
  if (!Number.isInteger(args.runs) || args.runs < 1 || args.runs > 20) wrong('--runs is a number from 1 to 20.');
  if (args.run && !args.out) wrong('--run needs --out, a file for the answers.');
  if (args.models.length === 0) args.models = ['claude-haiku-5-5', 'claude-sonnet-5-6'];
  return args;
}

const set = readSet();
const SYSTEM = PICK_PROMPT;
/** What the answers are answers to: with another prompt, form or note they are not to be compared. */
const ASKED = crypto.createHash('sha256').update(JSON.stringify([SYSTEM, PICK_SCHEMA, set.notes.map((one) => askFor(set, one))])).digest('hex').slice(0, 16);

// ── what it would take ──────────────────────────────────────────────────────

/** About how many tokens a text is: Russian takes about one for two characters, the rest one for three or so. */
const tokensOf = (text) => {
  const russian = (text.match(/\p{Script=Cyrillic}/gu) ?? []).length;
  return Math.ceil(russian / 2 + (text.length - russian) / 3.3);
};
const thousands = (count) => `${Math.max(1, Math.round(count / 1000))} 000`;

function estimate({ models, runs }) {
  const fixed = tokensOf(SYSTEM) + tokensOf(JSON.stringify(PICK_SCHEMA));
  const sent = set.notes.reduce((sum, one) => sum + fixed + tokensOf(askFor(set, one)), 0) * runs;
  const back = set.notes.reduce((sum, one) => sum + tokensOf(JSON.stringify(carefulAnswer(one))), 0) * runs;
  for (const model of models) console.log(`${model}: ${set.notes.length * runs} runs, about ${thousands(sent)} tokens in and ${thousands(back)} out, without what Claude Code adds and what the model thinks.`);
  console.log('Nothing was asked. Add --run --out <file> to ask, with your own Claude account.');
}

// ── asking ──────────────────────────────────────────────────────────────────

let run = null;
process.on('exit', () => run?.stop());
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

/** One run: { answer } or { trouble, ends }, `ends` when the next one would fare no better. The runner's own words are not kept. */
async function ask(model, one) {
  process.env.AGENTMASH_MEETINGS_MODEL = model;
  run = observe.startRun(readerCommand({ system: SYSTEM, schema: PICK_SCHEMA }), askFor(set, one), { limitMs: RUN_MS });
  const started = Date.now();
  const over = await run.done;
  run = null;
  const read = observe.readRun(over, { asked: model, who: 'the reader' });
  const cost = { ms: Date.now() - started, ...observe.usageOf(read.cli) };
  if (read.unstarted) return { trouble: 'claude could not be started', ends: true, cost };
  if (read.hold) return { trouble: 'a usage limit was reached', ends: true, cost };
  if (read.failed) return { trouble: read.model ? 'the model cannot be used' : read.access ? 'claude is not signed in' : 'claude failed', ends: Boolean(read.model || read.access), cost };
  if (read.bad) return { trouble: over.timedOut ? 'no answer in time' : 'an answer of no use', cost };
  return { answer: read.out.structured_output ?? null, cost };
}

const answersOf = (kept) => kept.map((asked) => Object.fromEntries(Object.entries(asked).map(([name, { answer }]) => [name, answer ?? null])));

/** Prints what the kept answers of each model come to. True when every one of them is whole and passes. */
function tell(kept) {
  let good = true;
  for (const [model, { runs, asked }] of Object.entries(kept.models)) {
    const done = asked.reduce((sum, answers) => sum + Object.keys(answers).length, 0);
    const wanted = runs * set.notes.length;
    if (done < wanted) {
      console.log(`${model}: ${done} of ${wanted} runs are done. The same line goes on from there.`);
      good = false;
      continue;
    }
    const said = report(model, set, answersOf(asked));
    console.log(said);
    const costs = asked.flatMap((answers) => Object.values(answers).map((one) => one.cost ?? {}));
    const sum = (key) => costs.reduce((all, cost) => all + (cost[key] ?? 0), 0);
    console.log(`  it took ${sum('tokens_in') + sum('cache_read') + sum('cache_write')} tokens in, ${sum('tokens_out')} out, ${Math.round(sum('ms') / costs.length / 100) / 10} s a run\n`);
    good &&= said.endsWith(`${model} passes.`);
  }
  return good;
}

async function measure({ models, runs, out }) {
  const kept = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : { asked: ASKED, models: {} };
  if (kept.asked !== ASKED) wrong(`${out} holds answers to another prompt or other notes. Take another file.`);
  const keep = () => fs.writeFileSync(out, `${JSON.stringify(kept, null, 1)}\n`);
  for (const model of models) {
    const mine = (kept.models[model] ??= { runs, asked: [] });
    mine.runs = Math.max(runs, mine.asked.length);
    for (let turn = 0; turn < runs; turn++) for (const one of set.notes) {
      const answers = (mine.asked[turn] ??= {});
      if (answers[one.name] && !answers[one.name].trouble) continue;
      const got = await ask(model, one);
      if (got.ends) {
        keep();
        console.log(`Stopped: ${got.trouble}.`);
        return tell(kept);
      }
      answers[one.name] = got;
      keep();
    }
  }
  return tell(kept);
}

const args = argsOf(process.argv.slice(2));
if (args.score) {
  if (!fs.existsSync(args.score)) wrong(`There is no ${args.score}.`);
  const kept = JSON.parse(fs.readFileSync(args.score, 'utf8'));
  if (kept.asked !== ASKED) wrong(`${args.score} holds answers to another prompt or other notes.`);
  process.exitCode = tell(kept) ? 0 : 1;
} else if (args.run) process.exitCode = (await measure(args)) ? 0 : 1;
else estimate(args);
