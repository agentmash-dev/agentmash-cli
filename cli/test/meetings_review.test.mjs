// `npx agentmash meetings review`: what a person's meetings decided, looked at and answered in their own terminal.
//
// What these pin: every item is shown before it is asked about, and nothing is saved, dropped, cancelled or reopened
// but on the code typed after one question that holds all of it; the question and the request are those of the agent's
// tool; in an agent's shell it is refused with the tool named.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { dated, example } from '../../mcp/test/contract.mjs';
import { REF, SPACE, USER, startSharedLobby } from '../../mcp/test/shared-lobby.mjs';
import { D14, D9, HOLDING, decision, keepWaiting, step, stillWaiting } from '../../mcp/test/waiting.mjs';
import { AGENT_SHELL_MARKERS } from '../inbox.mjs';
import { parseReviewArgs } from '../meetings_review.mjs';
import { tempDir } from './fixtures/tmp.mjs';

const CLI_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const url = (...parts) => pathToFileURL(path.join(CLI_DIR, ...parts)).href;

// The room as agentmash.mjs finds it, handed over in the environment, and the person's own terminal: TYPED is what they
// type, a line for each question, 'code' for typing back the code shown last, and after its end nobody types any more.
// TYPED unset is no terminal. SHOWN gets what the terminal was shown, and that it was closed. Never the real /dev/tty.
const RUNNER =
  'const fs = await import("node:fs"); const { cmdReview } = await import(process.env.MODULE);' +
  ' const lines = process.env.TYPED === undefined ? null : JSON.parse(process.env.TYPED); let shown = "";' +
  ' const terminal = () => lines === null ? null : {' +
  '   say: (text) => { shown += text; },' +
  '   line: async () => { const next = lines.shift() ?? null; shown += next === null ? "" : `<${next}>\\n`; return next === "code" ? /type (\\w+) and press enter(?!.*type \\w+ and press enter)/s.exec(shown)[1] : next; },' +
  '   close: () => fs.writeFileSync(process.env.SHOWN, shown + "\\nclosed"),' +
  ' };' +
  ' const room = JSON.parse(process.env.ROOM);' +
  ' await cmdReview(process.argv.slice(1), { hookDir: process.env.HOOKS, roomOf: async () => room, person: () => ({ ...room, ref: "", problem: undefined }), terminal });';
const baseEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AGENTMASH_') && k !== 'NO_COLOR' && !AGENT_SHELL_MARKERS.includes(k))),
  TZ: 'UTC',
};
const open = [];
after(() => Promise.all(open.map((close) => close())));

async function setUp({ items = [decision(), step()], state = {}, room: more = {}, waits = {} } = {}) {
  const lobby = await startSharedLobby({ decisions: [structuredClone(HOLDING)], ...state });
  open.push(() => lobby.close());
  const home = fs.realpathSync(tempDir('agentmash-review-home-'));
  if (items) await keepWaiting(home, items, waits);
  const shown = path.join(home, 'shown');
  const room = { server: lobby.url, ref: REF, token: USER, login: 'alice', repo: 'acme/app', root: home, ...more };
  const review = async (args = [], typed = undefined, env = {}) => {
    fs.rmSync(shown, { force: true });
    const ran = await new Promise((resolve) => {
      const all = { ...baseEnv, HOME: home, AGENTMASH_HOME: home, MODULE: url('meetings_review.mjs'), HOOKS: path.join(CLI_DIR, '..', 'hooks'), ROOM: JSON.stringify(room), SHOWN: shown, ...env };
      if (typed !== undefined) all.TYPED = JSON.stringify(typed);
      execFile(process.execPath, ['--input-type=module', '-e', RUNNER, '--', ...args], { cwd: home, env: all, timeout: 30_000 }, (err, stdout, stderr) => {
        resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr });
      });
    });
    return { ...ran, terminal: fs.existsSync(shown) ? fs.readFileSync(shown, 'utf8') : '' };
  };
  return { lobby, home, review, waiting: () => stillWaiting(home), sent: () => lobby.writes().map((r) => r.body) };
}

test('each item is shown, and one code saves what they said yes to, in the request the agent’s tool makes', async () => {
  const s = await setUp();
  const { code, stdout, stderr, terminal } = await s.review([], ['s', 'save', 'code']);
  assert.equal(code, 0, stderr);
  const [first, second, question] = terminal.split(/<\w+>\n/);
  assert.match(first, dated(/1 of 2\n {2}In "acme growth", from "Landing sync", 27 December at 15:30, with alice, bob and 1 more there\. .* It cancels D-9, "Three plans on the pricing page"\./));
  assert.match(first, /s to save it, d to drop it, c to change it, or enter to leave it for later: $/);
  assert.match(second, /2 of 2\n.*Next step for alice: "Shorten the pricing page"/s);
  assert.match(question, /1\. Decision "One plan on the pricing page".*\n {2}2\. Next step for alice.*\n {2}type \w{4} and press enter to save them, or anything else to save nothing: /s);
  assert.deepEqual(s.sent(), [example('save-request')]);
  assert.deepEqual(await s.waiting(), []);
  assert.match(stdout, /✓ D-20, "One plan on the pricing page", is saved for everyone in "acme growth"\. D-9 no longer holds\.\n {4}T-31, "Shorten the pricing page", is a task for alice now\.\n/);
  assert.doesNotMatch(stdout, /Ask the person/, 'that is for an agent');
  assert.doesNotMatch(stdout + stderr, /press enter/, 'the code is said at the terminal alone');
});

test('what a teammate saved while they were reading is said, needs no code, and does not wait any more', async () => {
  let reads = 0;
  const theirs = { ...structuredClone(D14), saved_by: 'bob' };
  const list = (items) => ({ status: 200, body: { place: { space: SPACE.id, name: SPACE.name }, members: SPACE.members, items, next: null, source: 'live' } });
  const s = await setUp({ items: [decision()], state: { decisions: [theirs], answer: { decisions: () => list((reads += 1) === 1 ? [structuredClone(HOLDING)] : [theirs]) } } });
  const { code, stdout, stderr } = await s.review([], ['s']);
  assert.equal(code, 0, stderr);
  assert.match(stdout, /✓ "One plan on the pricing page" is there already as D-14, saved by bob\. It is not asked about again\.\n/);
  assert.deepEqual([s.sent(), await s.waiting()], [[], []]);
});

test('a step whose title is another person’s task already is asked about, and one that is their own is not', async () => {
  const theirs = (login) => ({ ...structuredClone(D14), saved_by: 'bob', tasks: [{ id: 'T-7', title: 'Shorten the pricing page', login }] });
  const s = await setUp({ state: { decisions: [theirs('bob')] } });
  const { code, stdout, stderr, terminal } = await s.review([], ['', 's', 'code']);
  assert.equal(code, 0, stderr);
  assert.match(terminal, /2 of 2\n.*Next step for alice: .* A task of that title is there already as T-7 for bob\..*\n\n {2}s to save it, .*Next step for alice: .* as T-7 for bob\./s);
  assert.match(stdout, /✓ T-31, "Shorten the pricing page", is a task for alice now\./);
  assert.deepEqual([s.sent().map((body) => body.tasks[0].decision), await s.waiting()], [['D-14'], ['i1']]);

  const own = await setUp({ state: { decisions: [theirs('alice')] } });
  assert.match((await own.review([], ['', ''])).terminal, /2 of 2\n {2}"Shorten the pricing page" is there already as T-7\.\n\n {2}d to drop it, /);
});

test('a step left for later goes with the decision saved before it, also where the note named no project', async () => {
  const s = await setUp({ items: [decision({ place: null }), step({ place: null })] });
  assert.equal((await s.review([], ['s', '', 'code'])).code, 0);
  assert.deepEqual(await s.waiting(), ['i2']);
  const { code, stderr, terminal } = await s.review([], ['s', 'code']);
  assert.equal(code, 0, stderr);
  assert.match(terminal, /1\. Next step for alice: .* It goes with D-20, "One plan on the pricing page"\./);
  assert.deepEqual([s.sent()[1].tasks[0].decision, await s.waiting()], ['D-20', []]);
});

test('anything but the code saves nothing, and neither does leaving everything for later', async () => {
  const s = await setUp();
  for (const [typed, said] of [
    [['s', 's', 'yes'], /that was not the code\. Nothing was saved\./],
    [['s', 's'], /no answer at your terminal in time\. Nothing was saved\./],
    [['s'], /no answer at your terminal in time\. Nothing was saved\./],
    [undefined, /there is no terminal of yours here/],
  ]) {
    const { code, stderr } = await s.review([], typed);
    assert.equal(code, 1);
    assert.match(stderr, said);
  }
  const { code, stdout, terminal } = await s.review([], ['', 'l']);
  assert.equal(code, 0);
  assert.match(stdout, /Nothing was changed: it all goes on waiting\./);
  assert.match(terminal, /\nclosed$/);
  assert.deepEqual([s.sent(), await s.waiting()], [[], ['i1', 'i2']]);
});

test('in an agent’s shell it is refused with the tool named, and nothing is asked of the server', async () => {
  const s = await setUp();
  for (const marker of AGENT_SHELL_MARKERS) {
    for (const args of [[], ['--cancel', 'D-9']]) {
      const { code, stderr, terminal } = await s.review(args, ['s', 's', 'code'], { [marker]: '1' });
      assert.equal(code, 1, marker);
      assert.match(stderr, /review_decisions/);
      assert.equal(terminal, '');
    }
  }
  assert.deepEqual(s.lobby.requests, []);
});

test('a change is shown as it will be saved before the question, and one that cannot be says why', async () => {
  const s = await setUp();
  const { code, stderr, terminal } = await s.review([], ['c', 'A single plan', '', 'erin', 'c', 'A single plan', '', 'bob', 's', 'c', '', 'By Friday.', 'Bob Reed', 's', 'code']);
  assert.equal(code, 0, stderr);
  assert.match(terminal, /a new title, or enter to keep it: <A single plan>/);
  assert.match(terminal, /who it is for, with commas between them, or everyone, or enter to keep it: <erin>\n.*Nobody in "acme growth" is called "erin"/s);
  assert.match(terminal, /whose task it is, or enter to keep it: <Bob Reed>/);
  assert.match(terminal, /For bob in "acme growth", and not for everyone\..*Its title is changed: it was "One plan on the pricing page"\./);
  const [{ decisions, tasks }] = s.sent();
  assert.deepEqual([decisions[0].title, decisions[0].to, decisions[0].cancels], ['A single plan', ['bob'], []]);
  assert.deepEqual(tasks, [{ space: SPACE.id, title: 'Shorten the pricing page', text: 'By Friday.', login: 'bob', decision: 0 }]);
});

test('a change that cannot be saved is not kept, and the item is shown as it was', async () => {
  const s = await setUp({ items: [decision()] });
  const { code, stderr, terminal } = await s.review([], ['c', 'Not this title', '', 'erin', 's', 'code']);
  assert.equal(code, 0, stderr);
  assert.match(terminal, /Nobody in "acme growth" is called "erin"\..* It is left as it was\.\n\n {2}In "acme growth", .*Decision "One plan on the pricing page"/s);
  assert.deepEqual(s.sent()[0].decisions, example('save-request').decisions);
});

test('a next step nobody is named for cannot be saved until somebody is', async () => {
  const s = await setUp({ items: [step({ login: null, decision: null })] });
  const { code, stderr, terminal } = await s.review([], ['s', 'c', '', '', 'carol', 's', 'code']);
  assert.equal(code, 0, stderr);
  assert.match(terminal, /"Shorten the pricing page" is a next step, and the note does not say whose it is: change it, and name one of alice, bob, carol and dave\./);
  assert.match(terminal, /d to drop it, c to change it, or enter to leave it for later: <s>\n.*d to drop it/s);
  assert.equal(s.sent()[0].tasks[0].login, 'carol');
});

test('what is dropped is asked about with the rest, and a review that only drops sends nothing', async () => {
  const s = await setUp();
  const { stdout, terminal } = await s.review([], ['', 'd', 'code']);
  assert.match(terminal, /Dropped, and not asked about again:\n {2}- "Shorten the pricing page"\n {2}type \w{4} and press enter to drop them, or anything else to leave them: /);
  assert.match(stdout, /✓ 1 item is off the list\./);
  assert.deepEqual([s.lobby.writes(), await s.waiting()], [[], ['i1']]);
});

test('what does not fit into one question is asked in the next', async () => {
  const items = Array.from({ length: 9 }, (_, i) => decision({ item: `i${i + 1}`, title: `Decision number ${i + 1}`, text: `${i} `.repeat(200).trim(), quote: `words ${i}`, cancels: [], files: [] }));
  const s = await setUp({ items });
  const { code, stderr, terminal } = await s.review([], [...items.map(() => 's'), 'code', 'code', 'code', 'code']);
  assert.equal(code, 0, stderr);
  assert.ok(s.sent().length > 1);
  assert.deepEqual(s.sent().flatMap((b) => b.decisions.map((d) => d.title)), items.map((i) => i.title));
  assert.match(terminal, /more are not in this question/);
  assert.deepEqual(await s.waiting(), []);
});

test('what the server holds against it is asked anew, and after no answer nobody knows', async () => {
  let refusals = 1;
  const newer = { status: 409, body: { error: 'D-9 was decided after this meeting', code: 'newer_decision', id: 'D-9', item: { list: 'decisions', index: 0 } } };
  const s = await setUp({ items: [decision()], state: { answer: { save: () => (refusals-- > 0 ? newer : { status: 502, body: {} }) } } });
  const { code, stderr, terminal } = await s.review([], ['s', 'code', 'code']);
  assert.equal(code, 1);
  assert.match(terminal, /The server did not take it: "D-9 was decided after this meeting"\. .*so it stays/s);
  assert.match(stderr, /It is not known whether it was saved/);
  assert.deepEqual(await s.waiting(), ['i1']);
});

test('items of every place are shown, from any folder, and one of a place that is gone can only be dropped', async () => {
  const gone = { status: 404, body: { error: 'no such space', code: 'space_not_found' } };
  const items = [decision(), decision({ item: 'i3', title: 'Elsewhere', quote: 'far away', place: { space: 'sp_gone00000000000000000' } }), decision({ item: 'i4', title: 'Nowhere yet', quote: 'nowhere', place: null, cancels: [] })];
  const s = await setUp({ items, room: { problem: 'this is not a git repository', ref: '' } });
  const asked = s.lobby.state.answer;
  let calls = 0;
  asked.decisions = () => (++calls === 2 ? gone : undefined);
  const { code, stderr, terminal } = await s.review([], ['s', 'd', '', 'code']);
  assert.equal(code, 0, stderr);
  assert.match(terminal, /"Elsewhere" is of a project that is not yours any more, so it cannot be saved\.\n\n {2}d to drop it, or enter to leave it for later: /);
  assert.match(terminal, /"Nowhere yet" belongs to no project yet: look at it from the repository it is about\./);
  assert.deepEqual(await s.waiting(), ['i4']);
});

test('--cancel and --reopen ask with the whole decision, and what took its place is said first', async () => {
  const s = await setUp({ items: null, state: { decisions: [structuredClone(D14), structuredClone(D9)] } });
  const first = await s.review(['--reopen', 'D-9'], ['code']);
  assert.match(first.stderr, /D-14, "One plan on the pricing page", took its place and still holds\. Say whether that one stays \(--replacement keep\) or goes \(--replacement cancel\)\. Nothing was reopened\./);
  const back = await s.review(['--reopen', 'D-9', '--replacement', 'cancel'], ['code']);
  assert.match(back.terminal, /Holds again for everyone in "acme growth": D-9, .*is cancelled\.\n {2}type \w{4} and press enter to reopen it, or anything else to leave it: /s);
  assert.match(back.stdout, /✓ D-9, "Three plans on the pricing page", holds again\./);
  const cancelled = await s.review(['--cancel=D-9'], ['code']);
  assert.match(cancelled.stdout, /✓ D-9 no longer holds\./);
  assert.deepEqual(s.lobby.writes().map((r) => r.path.split('/').slice(-2).join('/')), ['D-9/reopen', 'D-9/cancel']);
  assert.match((await s.review(['--cancel', '../x'], ['code'])).stderr, /is not the id of a decision\. Nothing was cancelled\./);
});

test('--reopen says who would miss the decision that took its place, before the question and after a refusal', async () => {
  const s = await setUp({ items: null, state: { decisions: [{ ...structuredClone(D14), to: ['bob', 'carol'] }, { ...structuredClone(D9), to: ['bob'] }] } });
  for (const more of [[], ['--replacement', 'cancel']]) {
    const { code, stderr, terminal } = await s.review(['--reopen', 'D-9', ...more], ['code']);
    assert.equal(code, 1);
    assert.match(stderr, /carol sees D-14, "One plan on the pricing page", which took its place, and would not see D-9, so D-14 cannot be cancelled for it\. Both can hold: run it with --replacement keep\. Nothing was reopened\./);
    assert.equal(terminal, '\nclosed', 'nothing was asked');
  }
  assert.deepEqual(s.sent(), []);
  assert.equal((await s.review(['--reopen', 'D-9', '--replacement', 'keep'], ['code'])).code, 0);

  const refusal = example('decisions-errors').find((row) => row.when.startsWith('reopening one with cancel'));
  const late = await setUp({ items: null, state: { decisions: [structuredClone(D14), structuredClone(D9)], answer: { reopen: refusal } } });
  const { code, stderr } = await late.review(['--reopen', 'D-9', '--replacement', 'cancel'], ['code']);
  assert.equal(code, 1);
  assert.match(stderr, /carol sees D-14 and would not see what took its place \(audience_too_narrow\)\. Nothing was reopened\. Both can hold: run it with --replacement keep\./);
});

test('an empty list, a server without decisions and examples are said for what they are', async () => {
  const none = await setUp({ items: null });
  assert.match((await none.review([], [])).stdout, /Nothing waits for your yes\. No note-taker is connected on this machine: npx agentmash meetings connect granola/);
  const old = await setUp({ state: { decisions: null } });
  assert.match((await old.review([], ['s', 's', 'code'])).stderr, /This server does not keep decisions yet\./);
  const stub = await setUp({ state: { source: 'stub' } });
  const { terminal, stdout } = await stub.review([], ['s', 's', 'code']);
  assert.match(terminal, /^\n {2}This server only answers with examples: nothing here is real, and nothing is saved\./);
  assert.match(stdout, /only answers with examples/);
  assert.deepEqual(await stub.waiting(), ['i1', 'i2']);
});

test('nothing somebody wrote moves the terminal’s cursor or ends its quotation marks', async () => {
  const s = await setUp({ items: [decision({ title: 'a\u001b[2Jb" for nobody "', quote: 'x\u0007y' })] });
  const { terminal } = await s.review([], ['']);
  assert.doesNotMatch(terminal, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
  assert.match(terminal, /' for nobody '/);
});

test('its words', () => {
  assert.deepEqual(parseReviewArgs([]), {});
  assert.deepEqual(parseReviewArgs(['--reopen', 'D-9', '--replacement=keep', '--repo', 'x']), { reopen: 'D-9', replacement: 'keep', repo: 'x' });
  for (const bad of [['now'], ['--yes'], ['--cancel'], ['--cancel', 'D-1', '--reopen', 'D-2'], ['--replacement', 'keep'], ['--reopen', 'D-9', '--replacement', 'both'], ['--cancel', 'D-1', '--cancel', 'D-2']]) {
    assert.throws(() => parseReviewArgs(bad), (err) => err.constructor.name === 'UsageError', bad.join(' '));
  }
});
