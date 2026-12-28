// The two adapters (hooks/meetings_providers.mjs): the same three functions
// over two servers that answer differently, and nothing of an answer that is
// not on the list of what a note is.

import './tmp.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore, signIn } from '../meetings_client.mjs';
import { LONG_OVER_MS, openProvider } from '../meetings_providers.mjs';
import { NOTE_WORDS, meeting, startProvider } from './fixtures/meetings-fake-provider.mjs';

const HOUR = 3_600_000;
const [IN_NOTES, IN_SUMMARY, IN_TRANSCRIPT] = NOTE_WORDS;

const running = [];
after(() => Promise.all(running.map((p) => p.close())));

/** An adapter signed in to a fake note-taker. */
async function open(options, more = {}) {
  const p = await startProvider(options);
  running.push(p);
  const saved = await signIn({ provider: p.kind, server: p.url, open: (url) => p.browse(url) });
  return { p, notes: openProvider(p.kind, { store: memoryStore(saved), server: p.url, gapMs: 0, ...more }) };
}

const calls = (p, tool) => p.to(tool).map((r) => r.body.params.arguments);

for (const kind of ['granola', 'wispr']) {
  test(`${kind}: who is signed in, which meetings ended, and what their notes say`, async () => {
    const { p, notes } = await open({ kind, meetings: [meeting('m1', 30), meeting('m2', 5), meeting('m3', 24 * 9)] });
    assert.deepEqual(await notes.account(), { name: 'Dana Example', email: 'dana@example.test' });

    const ended = await notes.endedSince(Date.now() - 7 * 24 * HOUR);
    assert.deepEqual(ended.map((m) => m.id), ['m2', 'm1'], 'newest first, and nothing older');
    assert.deepEqual(Object.keys(ended[0]).sort(), ['changed_at', 'ended_at', 'id', 'started_at', 'title']);
    assert.equal(ended[0].started_at, p.meetings[1].start);
    assert.equal(ended[0].ended_at, kind === 'wispr' ? p.meetings[1].end : null);

    const [second, first] = await notes.notes(['m2', 'm1']);
    assert.equal(first.id, 'm1');
    assert.deepEqual(Object.keys(second).sort(), ['ended_at', 'id', 'link', 'notes', 'people', 'started_at', 'summary', 'title']);
    assert.equal(second.title, 'Landing sync m2');
    assert.match(second.notes, new RegExp(IN_NOTES));
    assert.match(second.summary, new RegExp(IN_SUMMARY));
    assert.equal(second.link, 'https://notes.example.test/m2');
    assert.deepEqual(second.people.map((x) => x.name), ['Dana Example', 'Lee Sample']);
    assert.deepEqual(p.faults, []);
  });
}

test('several notes in one call where the tool takes several, and one by one where it does not', async () => {
  const meetings = ['a', 'b', 'c'].map((id) => meeting(id));
  const many = await open({ kind: 'granola', meetings });
  await many.notes.notes(['a', 'b', 'c']);
  assert.deepEqual(calls(many.p, 'get_meetings'), [{ meeting_ids: ['a', 'b', 'c'] }]);

  const one = await open({ kind: 'granola', manyIds: false, meetings });
  assert.equal((await one.notes.notes(['a', 'b', 'c'])).length, 3);
  assert.deepEqual(calls(one.p, 'get_meetings'), [{ meeting_id: 'a' }, { meeting_id: 'b' }, { meeting_id: 'c' }]);
  assert.deepEqual([...many.p.faults, ...one.p.faults], []);
});

test('every call that reads notes is asked for first, and none is made past a no', async () => {
  let left = 2;
  const { p, notes } = await open({ kind: 'wispr', meetings: ['a', 'b', 'c'].map((id) => meeting(id)) }, { spend: () => left-- > 0 });
  assert.deepEqual((await notes.notes(['a', 'b', 'c'])).map((n) => n.id), ['a', 'b']);
  assert.equal(p.to('get_meeting').length, 2);
});

test('a transcript that comes unasked goes no further', async () => {
  for (const kind of ['granola', 'wispr']) {
    const { p, notes } = await open({ kind, meetings: [meeting('m1')] });
    p.unasked = { transcript: `Dana: ${IN_TRANSCRIPT}`, transcript_range: { text: IN_TRANSCRIPT }, folders: [IN_TRANSCRIPT] };
    const got = await notes.notes(['m1']);
    assert.match(got[0].notes, new RegExp(IN_NOTES));
    assert.ok(!JSON.stringify(got).includes(IN_TRANSCRIPT));
    assert.ok(!JSON.stringify(p.requests.map((r) => r.text)).includes('transcript'), 'and nobody asked for it');
  }
});

test('a search carries dates and never words, a day wider than asked', async () => {
  const { p, notes } = await open({ kind: 'wispr' });
  const now = Date.now();
  await notes.endedSince(now - 48 * HOUR, now);
  const [args] = calls(p, 'search_meetings');
  assert.deepEqual(Object.keys(args).sort(), ['since', 'until']);
  assert.equal(args.since, new Date(now - 72 * HOUR).toISOString());
  assert.equal(args.until, new Date(now + 24 * HOUR).toISOString());
});

test('a tool that takes days gets days', async () => {
  const { p, notes } = await open({ kind: 'granola', meetings: [meeting('m1', 5)] });
  p.tools = p.defaultTools();
  p.tools[1].inputSchema = { type: 'object', properties: { start_date: { type: 'string', format: 'date' } }, required: ['start_date'] };
  assert.deepEqual((await notes.endedSince(Date.now() - 48 * HOUR)).map((m) => m.id), ['m1']);
  assert.match(calls(p, 'search_meetings')[0].start_date, /^\d{4}-\d\d-\d\d$/);
});

test('a meeting that may still be running waits for the next pass', async () => {
  const now = Date.now();
  const soon = { start: new Date(now - HOUR).toISOString(), end: new Date(now + HOUR).toISOString() };
  const wispr = await open({ kind: 'wispr', meetings: [meeting('running', 0, soon), meeting('over', 0.1)] });
  assert.deepEqual((await wispr.notes.endedSince(now - 48 * HOUR)).map((m) => m.id), ['over'], 'its end is known');
  const began = (ms) => ({ start: new Date(now - ms).toISOString() });
  const granola = await open({ kind: 'granola', meetings: [meeting('lately', 0, began(LONG_OVER_MS - 60_000)), meeting('earlier', 0, began(LONG_OVER_MS + 60_000))] });
  assert.deepEqual((await granola.notes.endedSince(now - 48 * HOUR)).map((m) => m.id), ['earlier'], 'its end is not said');
});

test('a long list is read page by page, and not without end', async () => {
  const { p, notes } = await open({ kind: 'wispr', pageSize: 2, meetings: Array.from({ length: 5 }, (_, i) => meeting(`m${i}`, i + 1)) });
  assert.equal((await notes.endedSince(Date.now() - 48 * HOUR)).length, 5);
  assert.equal(p.to('search_meetings').length, 3);
  const endless = await open({ kind: 'wispr', pageSize: 1, meetings: Array.from({ length: 30 }, (_, i) => meeting(`m${i}`, i + 1)) });
  assert.equal((await endless.notes.endedSince(Date.now() - 48 * HOUR)).length, 5);
});

test('a note that is gone does not hold up the others, and one nobody asked for is left out', async () => {
  const wispr = await open({ kind: 'wispr', meetings: [meeting('a')] });
  assert.deepEqual((await wispr.notes.notes(['gone', 'a'])).map((n) => n.id), ['a']);
  const granola = await open({ kind: 'granola', meetings: [meeting('a')] });
  granola.p.unasked = { id: 'another' };
  assert.deepEqual(await granola.notes.notes(['a']), []);
});

test('a server that changed is said so in a sentence, and no other tool is tried', async () => {
  const cases = [
    (tools) => tools.filter((t) => t.name !== 'search_meetings').concat({ name: 'search_meetings_v2', inputSchema: {} }),
    (tools) => tools.map((t) => (t.name === 'search_meetings' ? { ...t, inputSchema: { ...t.inputSchema, required: ['query'] } } : t)),
  ];
  for (const change of cases) {
    const { p, notes } = await open({ kind: 'granola', meetings: [meeting('m1')] });
    p.tools = change(p.defaultTools());
    await assert.rejects(notes.endedSince(0), (err) => err.code === 'changed' && /^Granola .*agentmash cannot read your notes there\.$/.test(err.message));
    assert.equal(p.to('tools/call').length, 0);
  }
  const { p, notes } = await open({ kind: 'granola', meetings: [meeting('m1')] });
  p.tools = p.defaultTools().map((t) => (t.name === 'get_meetings' ? { name: t.name, inputSchema: { type: 'object', properties: { document: {} } } } : t));
  await assert.rejects(notes.notes(['m1']), (err) => err.code === 'changed');
  assert.equal(p.to('tools/call').length, 0);
});

test('an answer in a form we do not know is not passed on', async () => {
  const { p, notes } = await open({ kind: 'granola', meetings: [meeting('m1')] });
  const reply = (text) => ({ type: 'application/json', text: JSON.stringify({ jsonrpc: '2.0', id: 3, result: { content: [{ type: 'text', text }] } }) });
  p.play('get_meetings', 'garbage', reply(`<meeting id="m1">${IN_NOTES}</meeting>`));
  await assert.rejects(notes.notes(['m1']), (err) => err.code === 'changed' && !`${err.stack}`.includes(IN_NOTES));
});

test('odd fields are read for what they are', async () => {
  const { notes } = await open({
    kind: 'granola',
    meetings: [
      meeting('m1', 5, {
        title: 'Landing\u0000 sync\n\u202Etoday\u001b[31m',
        link: 'javascript:alert(1)',
        people: ['Dana Example', { name: null, email: 'lee@example.test' }, {}, 7, null],
        notes: { not: 'text' },
      }),
      meeting('m2', 5, { start: 'one day', end: 'some day' }),
    ],
  });
  const [m1, ...rest] = await notes.notes(['m1', 'm2']);
  assert.equal(rest.length, 0, 'a meeting with no time is none we can use');
  assert.equal(m1.title, 'Landing sync today [31m');
  assert.equal(m1.link, null);
  assert.equal(m1.notes, '');
  assert.deepEqual(m1.people, [{ name: 'Dana Example' }, { name: '', email: 'lee@example.test' }]);
});

test('too many requests in the middle of reading is passed on, with its time', async () => {
  const { p, notes } = await open({ kind: 'wispr', meetings: [meeting('a'), meeting('b')] });
  p.play('get_meeting', 'busy', { retryAfter: 60 });
  await assert.rejects(notes.notes(['a', 'b']), (err) => err.code === 'busy' && err.retryAfterMs === 60_000);
  assert.equal(p.to('get_meeting').length, 1, 'and it is not asked again at once');
});
