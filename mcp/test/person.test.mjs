// The one question this server asks: whether the person says yes to something that leaves this machine in their name
// (elicitation/create, https://modelcontextprotocol.io/specification/2025-06-18/client/elicitation).
//
// What these pin: only `accept` with the content that says yes is a yes. A no, a closed dialog, a form a client
// accepted by itself, an error, silence, a call the client cancelled and an input that ended are each no yes, with
// their own reason; a client that said it can ask is never told to confirm by itself, whatever it says afterwards; and
// a question nobody waits for any longer is taken back, so a later yes to it does nothing; and one question is open at a
// time, under a call of its own.
//
// A tool that asks and does nothing else stands in for the ones that do (share.test.mjs has those): createServer({ send, call }).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { createServer } from '../../hooks/mcp_server.mjs';
import { renderNoYes } from '../../hooks/mcp_render.mjs';
import { example } from './contract.mjs';
import { tempDir } from './tmp.mjs';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'hooks', 'mcp_server.mjs');
const QUESTION = {
  message: 'To alice and bob in "acme": "pricing-rules.md", 3.1 KB.',
  title: 'Send it?',
  yes: 'send',
  no: 'do not send',
};

/** Long enough for every promise that is ready to have run. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

/**
 * A server whose every tool asks QUESTION and answers with what came of it, and what it wrote. `question` is laid over
 * QUESTION; `after` runs once the answer is in, before the tool would send.
 */
function askingServer({ question = {}, after = null } = {}) {
  const sent = [];
  const outcomes = [];
  const server = createServer({
    send: (message) => sent.push(message),
    call: async (name, args, person) => {
      // seconds, not the ten minutes a person has: a question this file lost track of fails its test, and never hangs it
      const outcome = await person.ask({ timeoutMs: 2000, ...QUESTION, ...question });
      if (after) await after();
      outcomes.push({ ...outcome, yesBy: person.yesBy, cancelled: person.cancelled() });
      return { content: [{ type: 'text', text: outcome.yes ? 'sent' : `not sent: ${outcome.why}` }] };
    },
  });
  const say = (message) => server.handleLine(JSON.stringify({ jsonrpc: '2.0', ...message }));
  return {
    server,
    sent,
    outcomes,
    say,
    /** What initialize says of the client; elicitation as given, or not said at all. */
    connect: (elicitation, id = 'init') =>
      say({ id, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: elicitation === undefined ? {} : { elicitation } } }),
    /** Starts a call and gives back the questions it put to the client. */
    async callAndAsk(id = 1) {
      const running = say({ id, method: 'tools/call', params: { name: 'any', arguments: {} } });
      await settled();
      return { running, asked: sent.filter((m) => m.method === 'elicitation/create') };
    },
    answers: () => sent.filter((m) => 'result' in m && m.id !== 'init').map((m) => m.result.content[0].text),
    takenBack: () => sent.filter((m) => m.method === 'notifications/cancelled').map((m) => m.params.requestId),
  };
}

test('the question is one the client can show: a message, and a choice that has to be made, with nothing chosen for the person', async () => {
  const s = askingServer();
  await s.connect({});
  const { running, asked } = await s.callAndAsk();
  assert.equal(asked.length, 1);
  const [{ jsonrpc, id, params }] = asked;
  assert.equal(jsonrpc, '2.0');
  assert.equal(typeof id, 'string');
  assert.notEqual(id, 1, 'an id of our own, never the call’s');
  assert.equal(params.message, QUESTION.message);
  assert.equal('mode' in params, false, 'a form is the only kind 2025-06-18 has, and it has no word for it');
  // the contract's form word for word: the two answers are what the person reads
  assert.deepEqual(params.requestedSchema, example('elicitation').requestedSchema);
  assert.equal(JSON.stringify(params).includes('default'), false);
  await s.say({ id, result: { action: 'accept', content: { answer: 'send' } } });
  await running;
  assert.deepEqual(s.answers(), ['sent']);
  assert.deepEqual(s.outcomes, [{ yes: true, yesBy: 'question', cancelled: false }]);
  assert.deepEqual(s.takenBack(), [], 'an answered question is not taken back');
});

for (const [what, answer, why] of [
  ['a no in the form', { result: { action: 'accept', content: { answer: 'do not send' } } }, 'said_no'],
  ['a decline', { result: { action: 'decline' } }, 'said_no'],
  ['a decline that carries a yes', { result: { action: 'decline', content: { answer: 'send' } } }, 'said_no'],
  ['a closed dialog', { result: { action: 'cancel' } }, 'closed'],
  ['an accept with no content', { result: { action: 'accept' } }, 'empty'],
  ['an accept with an empty content', { result: { action: 'accept', content: {} } }, 'empty'],
  ['an accept that says true', { result: { action: 'accept', content: { answer: true } } }, 'empty'],
  ['an accept with a yes in other words', { result: { action: 'accept', content: { answer: 'yes' } } }, 'empty'],
  ['an accept with the yes in capitals', { result: { action: 'accept', content: { answer: 'SEND' } } }, 'empty'],
  ['an accept with the yes in a list', { result: { action: 'accept', content: { answer: ['send'] } } }, 'empty'],
  ['an accept with the yes under another name', { result: { action: 'accept', content: { send: 'send' } } }, 'empty'],
  ['an accept whose content is the word alone', { result: { action: 'accept', content: 'send' } }, 'empty'],
  ['an action nobody knows', { result: { action: 'approve', content: { answer: 'send' } } }, 'not_shown'],
  ['a result that is nothing', { result: null }, 'not_shown'],
  ['an error', { error: { code: -32601, message: 'method not found' } }, 'not_shown'],
  ['an error beside a yes', { error: { code: -1, message: 'x' }, result: { action: 'accept', content: { answer: 'send' } } }, 'not_shown'],
]) {
  test(`${what} is no yes`, async () => {
    const s = askingServer();
    await s.connect({});
    const { running, asked } = await s.callAndAsk();
    await s.say({ id: asked[0].id, ...answer });
    await running;
    assert.deepEqual(s.answers(), [`not sent: ${why}`]);
    // and the same question cannot be answered again
    await s.say({ id: asked[0].id, result: { action: 'accept', content: { answer: 'send' } } });
    await settled();
    assert.deepEqual(s.answers(), [`not sent: ${why}`]);
  });
}

test('silence is no yes: the question is taken back, and a yes that comes later does nothing', async () => {
  const s = askingServer({ question: { timeoutMs: 20 } });
  await s.connect({});
  const { running, asked } = await s.callAndAsk();
  await running;
  assert.deepEqual(s.answers(), ['not sent: no_answer']);
  assert.deepEqual(s.takenBack(), [asked[0].id], 'so the client puts the dialog away');
  await s.say({ id: asked[0].id, result: { action: 'accept', content: { answer: 'send' } } });
  await settled();
  assert.equal(s.outcomes.length, 1);
  assert.equal(s.answers().length, 1);
});

test('a call the client cancelled gets no yes, before the answer or after it, and its question is taken back', async () => {
  const before = askingServer();
  await before.connect({});
  const first = await before.callAndAsk(7);
  await before.say({ method: 'notifications/cancelled', params: { requestId: 7 } });
  await first.running;
  assert.deepEqual(before.outcomes, [{ yes: false, why: 'call_cancelled', yesBy: 'question', cancelled: true }]);
  assert.deepEqual(before.takenBack(), [first.asked[0].id]);
  assert.deepEqual(before.answers(), [], 'the client stopped waiting for the call');
  await before.say({ id: first.asked[0].id, result: { action: 'accept', content: { answer: 'send' } } });
  await settled();
  assert.equal(before.outcomes.length, 1);

  // the yes and the cancelling read in one go: the lines are handled one after another, before the tool goes on
  const together = askingServer();
  await together.connect({});
  const second = await together.callAndAsk(8);
  void together.say({ id: second.asked[0].id, result: { action: 'accept', content: { answer: 'send' } } });
  void together.say({ method: 'notifications/cancelled', params: { requestId: 8 } });
  await second.running;
  assert.deepEqual(together.outcomes, [{ yes: false, why: 'call_cancelled', yesBy: 'question', cancelled: true }]);

  // cancelled while the tool works on after the yes: it can still see that before it sends
  let cancel = null;
  const later = askingServer({ after: () => cancel() });
  await later.connect({});
  const third = await later.callAndAsk(9);
  cancel = () => later.say({ method: 'notifications/cancelled', params: { requestId: 9 } });
  await later.say({ id: third.asked[0].id, result: { action: 'accept', content: { answer: 'send' } } });
  await third.running;
  assert.deepEqual(later.outcomes, [{ yes: true, yesBy: 'question', cancelled: true }]);
});

test('one question at a time: a second is refused at once, is never shown, and leaves the first as it was', async () => {
  const s = askingServer();
  await s.connect({});
  const one = await s.callAndAsk(1);
  const two = await s.callAndAsk(2);
  await two.running;
  assert.equal(two.asked.length, 1, 'the person has the first alone in front of them');
  assert.deepEqual(s.outcomes, [{ yes: false, why: 'busy', yesBy: 'question', cancelled: false }]);
  await s.say({ method: 'notifications/cancelled', params: { requestId: 2 } });
  assert.deepEqual(s.takenBack(), []);
  await s.say({ id: one.asked[0].id, result: { action: 'accept', content: { answer: 'send' } } });
  await one.running;
  assert.deepEqual(s.outcomes.map((o) => o.yes), [false, true]);

  // it was not kept for later: only a new call asks, and it may now
  await settled();
  const three = await s.callAndAsk(3);
  assert.equal(three.asked.length, 2);
  await s.say({ method: 'notifications/cancelled', params: { requestId: 3 } });
  await three.running;
  const four = await s.callAndAsk(4);
  assert.equal(four.asked.length, 3, 'a question that was taken back is not in the way either');
  await s.say({ id: four.asked[2].id, result: { action: 'decline' } });
  await four.running;
});

test('an id that is still open is refused for a second call, and the first keeps its question and its cancel', async () => {
  const s = askingServer();
  await s.connect({});
  const first = await s.callAndAsk(5);
  await s.say({ id: 5, method: 'tools/call', params: { name: 'any', arguments: {} } });
  await s.say({ id: 5, method: 'ping' });
  const refused = s.sent.filter((m) => m.id === 5);
  assert.deepEqual(refused.map((m) => m.error), Array(2).fill({ code: -32600, message: 'a request with this id is still open' }));
  assert.deepEqual(s.outcomes, [], 'the second never reached the tool');

  // before, the second call's end took the first out of the list, and this cancel found nobody
  await s.say({ method: 'notifications/cancelled', params: { requestId: 5 } });
  await first.running;
  assert.deepEqual(s.outcomes, [{ yes: false, why: 'call_cancelled', yesBy: 'question', cancelled: true }]);
  await s.say({ id: 5, method: 'ping' });
  assert.deepEqual(s.sent.at(-1), { jsonrpc: '2.0', id: 5, result: {} }, 'free again once the first is over');
});

for (const [what, question] of [
  ['values that are objects', { yes: { value: 'send', label: 'Send it' }, no: { value: 'no', label: 'Do not' } }],
  ['a yes that is not said', { yes: undefined }],
  ['a no that is not said', { no: undefined }],
  ['an empty yes', { yes: '' }],
  ['a blank no', { no: ' ' }],
  ['the same word twice', { yes: 'send', no: 'send' }],
  ['no message', { message: '' }],
]) {
  test(`a question with ${what} is never asked, and a bare accept has nothing to say yes to`, async () => {
    const s = askingServer({ question });
    await s.connect({});
    const { running, asked } = await s.callAndAsk();
    await running;
    assert.deepEqual([asked, s.outcomes], [[], []]);
    assert.match(s.sent.at(-1).error.message, /two different answers/);
  });
}

test('the end of the input is no yes: every open question settles, and none is asked after it', async () => {
  const s = askingServer();
  await s.connect({});
  const { running } = await s.callAndAsk(1);
  s.server.end();
  await running;
  assert.deepEqual(s.outcomes, [{ yes: false, why: 'ended', yesBy: 'question', cancelled: true }]);
  const { running: again, asked } = await s.callAndAsk(2);
  await again;
  assert.equal(asked.length, 1, 'the one from before');
  assert.equal(s.outcomes[1].why, 'ended');
});

test('who gives the yes is settled by what the client said as it connected, and no later word takes it back', async () => {
  const yesBy = async (...connections) => {
    const s = askingServer({ question: { timeoutMs: 5 } });
    let n = 0;
    for (const c of connections) await s.connect(c, `init${n++}`);
    const { running, asked } = await s.callAndAsk(99);
    await running;
    return [s.outcomes[0].yesBy, asked.length, s.outcomes[0].yes ? 'yes' : s.outcomes[0].why];
  };
  assert.deepEqual(await yesBy(), [null, 0, 'cannot_ask'], 'a client that has said nothing yet can neither be asked nor confirm');
  assert.deepEqual(await yesBy(undefined), ['confirm', 0, 'cannot_ask'], 'one that cannot ask');
  assert.deepEqual(await yesBy(null), ['confirm', 0, 'cannot_ask']);
  assert.deepEqual(await yesBy({}), ['question', 1, 'no_answer'], 'an empty word is the form, as 2025-06-18 says it');
  assert.deepEqual(await yesBy({ form: {} }), ['question', 1, 'no_answer']);
  assert.deepEqual(await yesBy({ form: {}, url: {} }), ['question', 1, 'no_answer']);
  assert.deepEqual(await yesBy({ url: {} }), ['question', 0, 'cannot_ask'], 'one that only opens links shows no form, and still never confirms by itself');
  assert.deepEqual(await yesBy({}, undefined), ['question', 0, 'cannot_ask'], 'said once, it holds: connecting again without the word opens no other way');
  assert.deepEqual(await yesBy(undefined, {}), ['question', 1, 'no_answer']);
});

test('an answer to something this server never asked is ignored, as before', async () => {
  const s = askingServer();
  await s.connect({});
  await s.say({ id: 'nobody-asked', result: { action: 'accept', content: { answer: 'send' } } });
  await s.say({ id: 5, error: { code: -32601, message: 'no' } });
  await settled();
  assert.deepEqual(s.sent.map((m) => m.id), ['init']);
});

test('a yes is for the question it names, and never for one that is over', async () => {
  const s = askingServer();
  await s.connect({});
  const yes = { result: { action: 'accept', content: { answer: 'send' } } };
  const one = await s.callAndAsk(1);
  const first = one.asked[0].id;
  await s.say({ id: first, result: { action: 'decline' } });
  await one.running;
  const two = await s.callAndAsk(2);
  const second = two.asked[1].id;
  assert.notEqual(first, second);
  for (const id of [first, 'nobody-asked', 1, 2, `${second} `, second.toUpperCase()]) await s.say({ id, ...yes });
  await settled();
  assert.equal(s.outcomes.length, 1, 'the second still waits');
  await s.say({ id: second, ...yes });
  await two.running;
  assert.deepEqual(s.answers(), ['not sent: said_no', 'sent']);
});

/** A script that serves on stdio with a tool that asks, through start(), as the launcher starts it. */
function asker() {
  return [
    '--input-type=module',
    '-e',
    `const { start } = await import(${JSON.stringify(pathToFileURL(SERVER).href)});
     await start({ call: async (name, args, person) => {
       const outcome = await person.ask(${JSON.stringify(QUESTION)});
       process.stderr.write('outcome ' + JSON.stringify(outcome) + '\\n');
       return { content: [{ type: 'text', text: outcome.yes ? 'sent' : 'not sent: ' + outcome.why }] };
     } });`,
  ];
}

test('over stdio with the SDK’s own client: the person is asked, and what they said is what the tool hears', async () => {
  const dir = tempDir('agentmash-person-');
  const client = new Client({ name: 'mcp-test', version: '0.0.0' }, { capabilities: { elicitation: {} } });
  const answers = [{ action: 'accept', content: { answer: 'send' } }, { action: 'decline' }];
  const shown = [];
  client.setRequestHandler(ElicitRequestSchema, async (request) => {
    shown.push(request.params.message);
    return answers.shift();
  });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: asker(), cwd: dir, env: { PATH: process.env.PATH, HOME: dir, AGENTMASH_HOME: dir }, stderr: 'pipe' }));
  try {
    const said = async () => (await client.callTool({ name: 'any', arguments: {} })).content[0].text;
    assert.equal(await said(), 'sent');
    assert.equal(await said(), 'not sent: said_no');
    assert.deepEqual(shown, [QUESTION.message, QUESTION.message]);
  } finally {
    await client.close();
  }
});

test('over stdio, an input that ends with a question open settles it and lets the process go', async () => {
  const dir = tempDir('agentmash-person-');
  const child = spawn(process.execPath, asker(), { cwd: dir, env: { PATH: process.env.PATH, HOME: dir, AGENTMASH_HOME: dir }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stderr.on('data', (chunk) => (err += chunk));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  child.stdout.on('data', (chunk) => {
    out += chunk;
    if (out.includes('elicitation/create')) child.stdin.end();
  });
  const line = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  line({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: { elicitation: {} }, clientInfo: { name: 'by-hand', version: '0' } } });
  line({ id: 2, method: 'tools/call', params: { name: 'any', arguments: {} } });
  // by itself: a question left open would hold the process for its ten minutes
  const giveUp = setTimeout(() => child.kill('SIGKILL'), 20_000);
  assert.equal(await exited, 0, err);
  clearTimeout(giveUp);
  assert.match(err, /outcome \{"yes":false,"why":"ended"\}/);
});

test('after anything but a yes the contract’s two sentences stand, with the reason before them', () => {
  const words = { nothing: 'Nothing was sent.', instead: 'npx agentmash context share <file> --to bob' };
  const stands = 'Nothing was sent. You can send it yourself: npx agentmash context share <file> --to bob';
  for (const why of ['said_no', 'closed', 'empty', 'no_answer', 'not_shown', 'cannot_ask', 'call_cancelled', 'ended', 'busy', 'a reason from later']) {
    const said = renderNoYes(why, words);
    assert.ok(said.endsWith(` ${stands}`), said);
    assert.match(said.slice(0, -stands.length), /^[A-Z][^.]*\. $/, `the reason is a sentence of its own: ${said}`);
    assert.doesNotMatch(said, /[—–]/, said);
  }
  // a client can decline by itself (Codex with approvals off does), so the answer was no, not the person
  assert.match(renderNoYes('said_no', words), /^The answer was no\. /);
  assert.equal(renderNoYes('said_no', { nothing: 'Nothing was saved.' }), 'The answer was no. Nothing was saved.', 'no other way to name');
  assert.equal(
    renderNoYes('said_no', { nothing: 'Nothing was taken back.', does: 'take it back', instead: 'npx agentmash context take-back cx_1' }),
    'The answer was no. Nothing was taken back. You can take it back yourself: npx agentmash context take-back cx_1'
  );
});
