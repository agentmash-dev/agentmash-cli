// What a person shares, before anybody is asked about it (hooks/mcp_context.mjs): cleaned the way the server keeps a
// text, so the server has nothing left to change or refuse; then its secrets masked, each with its line in the file as
// the person has it open; then measured. And who it is for: names matched to the logins of the people in the place,
// or none of them when one is in doubt.
//
// The cleaning is held to the server's own (cleanItemText, itemTextProblem) by fixtures/shared-text.json, which
// server/test/shared-text.test.ts reads too.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

import {
  cleanSharedText,
  dayWords,
  matchPeople,
  personWords,
  prepareSharedLine,
  prepareSharedText,
  progressWords,
  QUESTIONS,
  REVIEW_WORDS,
  reviewTokens,
  SHARED_TEXT_MAX_BYTES,
  shellWord,
  sizeWords,
} from '../../hooks/mcp_context.mjs';
import { KEPT_LINES, MASKED_LINES } from '../../hooks/test/secret-lines.mjs';
import { example, share } from './contract.mjs';

const { cases } = JSON.parse(fs.readFileSync(new URL('./fixtures/shared-text.json', import.meta.url), 'utf8'));

// put together here, so that no file of ours holds what a scanner reads as a key
const STRIPE = ['sk', 'live', 'a1B2c3D4e5F6g7H8i9J0'].join('_');
const PEM = (kind) => `-----${kind} RSA PRIVATE KEY-----`;
const at = (...lines) => lines.map((l) => (Array.isArray(l) ? { from: l[0], to: l[1] } : { from: l, to: l }));

for (const { name, input, text, hidden = [] } of cases) {
  test(`cleaned: ${name}`, () => {
    const cleaned = cleanSharedText(input);
    assert.equal(cleaned.text, text);
    assert.deepEqual(cleaned.hidden, { count: hidden.length, places: at(...new Set(hidden)) });
    assert.deepEqual(cleanSharedText(text), { text, hidden: { count: 0, places: [] } }, 'cleaned once, there is nothing left to clean');
  });
}

test('a text that needs nothing goes as it is, measured in bytes and not in letters', () => {
  assert.deepEqual(prepareSharedText('цена: 5 €\r\n'), {
    text: 'цена: 5 €',
    bytes: Buffer.byteLength('цена: 5 €'),
    hidden: { count: 0, places: [] },
    masked: { count: 0, places: [] },
    problem: null,
  });
});

test('a secret is masked, and its line is the one in the file the person has open', () => {
  const ready = prepareSharedText(`\uFEFF\r\n\r\n# keys\r\nstripe: ${STRIPE}\r\n\r\ntwo on one line: ${STRIPE} ${STRIPE}\r\nthe end`);
  assert.equal(ready.text, '# keys\nstripe: [hidden]\n\ntwo on one line: [hidden] [hidden]\nthe end');
  assert.deepEqual(ready.masked, { count: 3, places: at(4, 6) }, 'the blank lines on top are lines of the file');
  assert.equal(ready.bytes, Buffer.byteLength(ready.text), 'measured once masked');
  assert.equal(ready.problem, null);
});

test('a private key is one secret over its lines, and what stands under it keeps its own line', () => {
  const ready = prepareSharedText(
    ['one', PEM('BEGIN'), 'MIIEowIBAAKCAQEAx', 'q83vEjRWeJCrze8SNFZ4', PEM('END'), 'six', `password: hunter2`, 'eight', STRIPE].join('\n')
  );
  assert.equal(ready.text, 'one\n[hidden]\nsix\npassword: [hidden]\neight\n[hidden]');
  assert.deepEqual(ready.masked, { count: 3, places: at([2, 5], 7, 9) });

  // a key whose end is not there hides everything after it, and the lines say how far that went
  const cut = prepareSharedText(['one', PEM('BEGIN'), 'MIIEowIBAAKCAQEAx', 'and the rest of the page'].join('\n'));
  assert.equal(cut.text, 'one\n[hidden]');
  assert.deepEqual(cut.masked, { count: 1, places: at([2, 4]), unfinishedKey: 2 });
});

test('a secret whose name is on the line above is masked and counted there', () => {
  const ready = prepareSharedText('db\npassword:\n  hunter2\nnext\n' + STRIPE);
  assert.equal(ready.text, 'db\n[hidden]\nnext\n[hidden]');
  assert.deepEqual(ready.masked, { count: 2, places: at([2, 3], 5) });
});

test('a mask that takes a [hidden] the file had already is still a change the person is told of', () => {
  const ready = prepareSharedText('was [hidden] before\npassword: abc1[hidden]def1234');
  assert.equal(ready.text, 'was [hidden] before\npassword: [hidden]');
  assert.deepEqual(ready.masked, { count: 1, places: at(2) });
  for (const already of ['was [hidden] before', 'password: [hidden]']) {
    const same = prepareSharedText(already);
    assert.deepEqual([same.text, same.masked], [already, { count: 0, places: [] }], already);
  }
});

test('every kind of secret under a name is masked and counted once on its own line, and what only looks like one stays', () => {
  for (const [kind, text, want] of MASKED_LINES) {
    const ready = prepareSharedText(text);
    assert.equal(ready.text, cleanSharedText(want).text, kind);
    const line = text.split('\n').findIndex((was, i) => was !== want.split('\n')[i]) + 1;
    assert.deepEqual(ready.masked, { count: 1, places: at(line) }, kind);
  }
  for (const text of KEPT_LINES) {
    const ready = prepareSharedText(text);
    assert.deepEqual([ready.text, ready.masked.count], [cleanSharedText(text).text, 0], text);
  }
});

test('hidden characters inside a key do not keep it from being masked', () => {
  const ready = prepareSharedText(`a\n${STRIPE.slice(0, 12)}\u200B${STRIPE.slice(12)}`);
  assert.equal(ready.text, 'a\n[hidden]');
  assert.deepEqual([ready.hidden, ready.masked], [{ count: 1, places: at(2) }, { count: 1, places: at(2) }]);
});

test('what is ready to go is ready for good: getting it ready again changes nothing', () => {
  const rough = [...cases.map((c) => c.input), `token = "${STRIPE}"  `, `${PEM('BEGIN')}\nMIIE\n${PEM('END')}  \n\n`, 'postgres://app:s3cr3t-pw@db/x\u200B '];
  for (const input of [...rough, rough.join('\r\n')]) {
    const once = prepareSharedText(input);
    const twice = prepareSharedText(once.text);
    assert.equal(twice.text, once.text, JSON.stringify(input));
    assert.deepEqual([twice.hidden.count, twice.masked.count], [0, 0], JSON.stringify(input));
  }
});

test('too large is asked of what would go, after the masks, and nothing to say is said so', () => {
  assert.equal(SHARED_TEXT_MAX_BYTES, 64 * 1024);
  const full = 'я'.repeat(SHARED_TEXT_MAX_BYTES / 2);
  assert.equal(prepareSharedText(full).problem, null);
  assert.equal(prepareSharedText(`${full}\n\n`).problem, null, 'the blank lines at the end do not go');
  assert.equal(prepareSharedText(`${full}a`).problem, 'too_large');
  assert.equal(prepareSharedText(`${'a '.repeat(SHARED_TEXT_MAX_BYTES / 2 - 10)}${STRIPE}`).problem, null, 'over it before the key is masked');
  assert.equal(prepareSharedText(' \u200B\r\n').problem, 'empty');
});

test('a title and a summary are one line, cleaned, masked and counted in characters', () => {
  assert.deepEqual(prepareSharedLine('  pricing-rules.md ', 200), { text: 'pricing-rules.md', hidden: 0, masked: 0, problem: null });
  assert.deepEqual(prepareSharedLine('one plan\r\n\ton the page\u2028the rest', 200).text, 'one plan on the page the rest');
  assert.deepEqual(prepareSharedLine('pri\u202Ecing\u200B.md', 200), { text: 'pricing.md', hidden: 2, masked: 0, problem: null });
  assert.deepEqual(prepareSharedLine(`${STRIPE}.txt`, 200), { text: '[hidden].txt', hidden: 0, masked: 1, problem: null });
  assert.equal(prepareSharedLine('\u{1F680}'.repeat(200), 200).problem, null);
  assert.equal(prepareSharedLine('\u{1F680}'.repeat(201), 200).problem, 'too_long');
  assert.equal(prepareSharedLine('\u200B ', 200).problem, 'empty');
});

// ── who it is for ──────────────────────────────────────────────────────────

const PEOPLE = [
  { login: 'Carol-K', display_name: 'Carol', is_you: true },
  { login: 'bob', display_name: 'Боб Иванов', is_you: false },
  { login: 'dave', display_name: 'Dave', is_you: false },
  { login: 'erin-1', display_name: 'Erin', is_you: false },
  { login: 'erin-2', display_name: 'erin', is_you: false },
  { login: 'jose', display_name: 'José', is_you: false },
  { login: 'quiet', display_name: '', is_you: false },
  { login: 'older-server', is_you: false },
];

test('a name is a login, with or without its @ and in any case, or else the display name of one person', () => {
  const to = (...names) => matchPeople(names, PEOPLE);
  assert.deepEqual(to('bob'), { ok: true, logins: ['bob'], you: false });
  assert.deepEqual(to(' @BOB '), { ok: true, logins: ['bob'], you: false });
  assert.deepEqual(to('боб иванов'), { ok: true, logins: ['bob'], you: false });
  assert.deepEqual(to('Jose\u0301'), { ok: true, logins: ['jose'], you: false }, 'however its accent is written');
  assert.deepEqual(to('dave', 'bob', '@Dave', 'Боб Иванов'), { ok: true, logins: ['dave', 'bob'], you: false }, 'each once, in the order they were named');
});

test('one name in doubt and nobody is matched, with what is wrong with each', () => {
  assert.deepEqual(matchPeople(['bob', 'zoe', 'Erin'], PEOPLE), {
    ok: false,
    unknown: ['zoe'],
    doubtful: [{ name: 'Erin', logins: ['erin-1', 'erin-2'] }],
  });
  for (const name of ['bo', 'bob ivanov', 'Боб', '', '  ', '@', 'everyone', 'bob, dave', '@@bob']) {
    assert.deepEqual(matchPeople([name], PEOPLE), { ok: false, unknown: [name], doubtful: [] }, JSON.stringify(name));
  }
});

test('a login wins over somebody else’s display name, so nobody receives a file by calling themselves bob', () => {
  const people = [...PEOPLE, { login: 'mallory', display_name: 'bob', is_you: false }];
  assert.deepEqual(matchPeople(['bob'], people), { ok: true, logins: ['bob'], you: false });
});

test('naming yourself is left out and said, by either name', () => {
  assert.deepEqual(matchPeople(['carol-k', 'bob'], PEOPLE), { ok: true, logins: ['bob'], you: true });
  assert.deepEqual(matchPeople(['Carol'], PEOPLE), { ok: true, logins: [], you: true });
});

test('a list with rows that are not people matches the ones that are', () => {
  assert.deepEqual(matchPeople(['bob'], [null, {}, { login: 7 }, ...PEOPLE]), { ok: true, logins: ['bob'], you: false });
  assert.deepEqual(matchPeople(['bob'], undefined), { ok: false, unknown: ['bob'], doubtful: [] });
});

// ── the words, held to the contract ────────────────────────────────────────

const PAGE = fs.readFileSync(new URL('../../docs/plans/context/contract.md', import.meta.url), 'utf8');

test('what the person is asked is the contract’s, sentence by sentence and in its order', () => {
  assert.deepEqual(Object.entries(REVIEW_WORDS), Object.entries(example('review-words')));
  for (const [row, { title, yes, no }] of [
    ['sending, a new version, other people', QUESTIONS.send],
    ['taking back', QUESTIONS.take_back],
  ]) {
    assert.ok(PAGE.includes(`| ${row} | ${title} | \`${no}\`, \`${yes}\` |`), row);
  }
});

test('how far a file got is said in the contract’s words', () => {
  const said = [
    personWords({ login: 'carol', state: 'not_delivered', opened_sessions: 0, earlier: 1 }, 2),
    personWords({ login: 'bob', state: 'told', opened_sessions: 0 }, 2),
    personWords({ login: 'bob', state: 'opened', opened_sessions: 3 }, 2),
    personWords({ login: 'bob', state: 'opened', opened_sessions: 0 }, 2),
    progressWords({ totals: { people_told: 2, people_opened: 0, sessions_opened: 0 } }),
    progressWords({ totals: { people_told: 2, people_opened: 1, sessions_opened: 1 } }),
    progressWords({ totals: { people_told: 0, people_opened: 0, sessions_opened: 0 } }),
    progressWords(share('cx_takenback0000000000000')),
    progressWords({ to: [], people: [] }),
  ];
  // a day of another year says so, which the page, written in its own year, does not
  for (const words of said) assert.ok(PAGE.includes(`| ${words.replace(/ 2026$/, '')} |`), words);
  assert.equal(personWords({ login: 'bob', state: 'not_delivered', opened_sessions: 0 }, 1), 'bob: not delivered yet');
  assert.equal(progressWords({ to: [], people: [] }), 'nobody has it any more');
  // somebody may still join a place whose everyone is nobody yet, and one taken back says that
  assert.equal(progressWords({ to: 'everyone', people: [] }), 'not delivered yet');
  assert.match(progressWords({ to: [], people: [], taken_back_at: '2026-12-21T08:30:00.000Z' }), /^taken back on 21 December/);
  assert.equal(dayWords('2025-12-21T08:30:00.000Z', new Date('2026-12-27T12:00:00Z')), '21 December 2025');
  assert.deepEqual([0, 1, 98, 1023, 1024, 3174].map(sizeWords), ['0 bytes', '1 byte', '98 bytes', '1023 bytes', '1.0 KB', '3.1 KB']);
});

test('a token gives its review back once, for ten minutes, and only the newest twenty are kept', () => {
  let now = 0;
  const tokens = reviewTokens({ now: () => now });
  const review = { kind: 'send' };
  const token = tokens.give(review);
  assert.equal(tokens.take(token), review);
  assert.equal(tokens.take(token), null, 'used up');
  const old = tokens.give(review);
  now = 10 * 60_000 - 1;
  const late = tokens.give(review);
  now += 1;
  assert.equal(tokens.take(old), null, 'ten minutes are over');
  assert.equal(tokens.take(late), review);
  const many = Array.from({ length: 21 }, (_, n) => tokens.give({ n }));
  assert.equal(new Set(many).size, 21);
  assert.equal(tokens.take(many[0]), null);
  assert.deepEqual(tokens.take(many[1]), { n: 1 });
  for (const no of ['', 'constructor', undefined]) assert.equal(tokens.take(no), null);
});

test('no run of blanks, breaks or marks holds the machine, and a text far over the limit is not looked through', () => {
  const n = 60_000;
  const runs = {
    spaces: `a${' '.repeat(n)}b`,
    tabs: `a${'\t'.repeat(n)}b`,
    breaks: `a${'\n'.repeat(n)}b`,
    windows: `a${'\r\n'.repeat(n / 2)}b`,
    unseen: `a${'\u200b'.repeat(n / 3)}b`,
    quotes: '"'.repeat(n),
    passwords: 'password:\n  x1y2z3w4\n'.repeat(n / 22),
  };
  for (const [name, text] of Object.entries(runs)) {
    const began = performance.now();
    prepareSharedText(text);
    prepareSharedLine(text, 240);
    const took = performance.now() - began;
    // milliseconds here, and between half a second and nine before; far from both, for a machine that is busy
    assert.ok(took < 1500, `${name}: ${Math.round(took)} ms`);
  }
  assert.equal(prepareSharedText(`a${' '.repeat(n)}b`).text, `a${' '.repeat(n)}b`, 'blanks inside a line stay');
  assert.equal(prepareSharedText(`a${' '.repeat(n)}\n${'\n'.repeat(n)}`).text, 'a');
  assert.deepEqual(prepareSharedText('x'.repeat(2 * SHARED_TEXT_MAX_BYTES + 1)), {
    text: '',
    bytes: 2 * SHARED_TEXT_MAX_BYTES + 1,
    hidden: { count: 0, places: [] },
    masked: { count: 0, places: [] },
    problem: 'too_large',
  });
});

test('secrets over several lines are each on their own lines, however many there are', () => {
  const ready = prepareSharedText('\n\none\npassword:\n  x1y2z3w4\ntwo\npassword:\n  x1y2z3w4\n');
  assert.deepEqual(ready.masked, { count: 2, places: at([4, 5], [7, 8]) });
});

test('a name in a command to copy runs nothing in any shell, and where no quoting is safe the command says <file>', () => {
  const both = { 'docs/pricing-rules.md': 'docs/pricing-rules.md', '~/notes/plan_2.md': '~/notes/plan_2.md' };
  for (const platform of ['darwin', 'linux', 'win32']) {
    for (const [name, word] of Object.entries(both)) assert.equal(shellWord(name, platform), word, platform);
    // pasted, a line break is the enter key; and what cannot be seen is not the name the person reads
    for (const name of ['a\nrm -rf x.md', 'a\rb.md', 'a\u001b[2J.md', 'a\u202emd.exe', 'a\u2028b', 'a\u200bb.md', '--to=eve.md', '-y', '']) {
      assert.equal(shellWord(name, platform), '<file>', `${platform}: ${JSON.stringify(name)}`);
    }
  }
  assert.equal(shellWord('C:\\Users\\bob\\plan.md', 'win32'), 'C:\\Users\\bob\\plan.md');
  for (const name of ['$(calc).md', '`calc`.md', '%USERNAME%.md', 'my plan.md', 'a"b.md', "a'b.md", 'a;b.md', 'a&b.md', 'a|b.md', 'a,b.md', '@a.md', 'план.md', 'a^b', 'a!b', '{a}', 'a#b']) {
    assert.equal(shellWord(name, 'win32'), '<file>', name);
  }
  assert.equal(shellWord('$(calc).md', 'darwin'), "'$(calc).md'");
  assert.equal(shellWord('my plan.md', 'linux'), "'my plan.md'");
  assert.equal(shellWord("a'; calc; '.md", 'linux'), "'a'\\''; calc; '\\''.md'");
});

test('what a shell makes of such a word is the name again, and nothing else ran', { skip: process.platform === 'win32' }, () => {
  for (const name of ['my plan.md', "a'b'.md", '$(echo x).md', '`echo x`.md', '=ls', '~root', '!!', 'a\\b.md', '*', '{a,b}', '#a', "'"]) {
    assert.equal(execFileSync('/bin/sh', ['-c', `printf %s ${shellWord(name, 'linux')}`], { encoding: 'utf8' }), name);
  }
});
