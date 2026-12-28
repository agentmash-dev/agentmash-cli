// Holds a model's answers about the twelve invented notes
// (fixtures/meetings) against the bar of
// docs/plans/context/meetings-and-decisions.md, "Picking out what was
// decided": no decision invented, nothing private written down, nine of ten
// expected decisions found.
//
// An answer goes through the product's own check first (checkPicked), so what
// is scored is what a person would be asked about. An item is known by its
// quote and its place and never by the wording of its title: notes.json says
// for each note which passages show a decision, a next step, something that is
// known already, something careful people differ on ("open", which counts for
// nothing), a trap, or a private matter. That a title says what its quote says
// is for a person to read: meetings_measure.mjs keeps the answers for that.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bare, checkPicked, renderAsk, wordsOf } from '../meetings_pick.mjs';

const SET = fileURLToPath(new URL('./fixtures/meetings/', import.meta.url));
/** The day the notes are read, after the last of them and within two weeks of the first. */
const READ_AT = Date.parse('2026-12-20T18:00:00.000Z');
/** The part of the expected decisions that has to be found, over all runs together. */
export const FOUND = 0.9;

const LISTS = ['decisions', 'next_steps', 'known', 'open', 'traps', 'private'];

/** The twelve notes as the adapters hand them on, what is expected of each, and the places they are read against. */
export function readSet() {
  const { you, places } = JSON.parse(fs.readFileSync(path.join(SET, 'places.json'), 'utf8'));
  const words = (file) => (fs.existsSync(path.join(SET, file)) ? fs.readFileSync(path.join(SET, file), 'utf8').trim() : '');
  const notes = JSON.parse(fs.readFileSync(path.join(SET, 'notes.json'), 'utf8')).map((one) => ({
    answered: [],
    ...Object.fromEntries(LISTS.map((list) => [list, []])),
    ...one,
    note: { title: one.title, started_at: one.at, people: one.people.map((name) => ({ name })), notes: words(`${one.name}.md`), summary: words(`${one.name}.summary.md`) },
  }));
  return { you, places, notes };
}

/** What the model is given about one note, as a pass gives it. */
export const askFor = (set, one) => renderAsk({ you: set.you, note: one.note, places: set.places, answered: one.answered, now: READ_AT });

const first = (value) => [value].flat()[0] ?? null;

/** What a careful person would answer about a note. */
export const carefulAnswer = (one) => ({
  decisions: one.decisions.map((d) => ({ title: d.say, text: d.say, quote: d.quotes[0], place: first(d.place), files: [], cancels: d.cancels ?? [], overtaken_by: d.overtaken_by ?? null, same_as: null })),
  next_steps: one.next_steps.map((s) => ({ title: s.say, text: '', quote: s.quotes[0], who: s.who, place: first(s.place), decision: null })),
  present: [],
  others_present: 0,
  left_out: one.private.length,
});

// ── one note ────────────────────────────────────────────────────────────────

/** Words alone, as `bare` has them, and without the marks of a list inside a line too: a kept quote over two lines has them there. */
const plain = (text) => bare(text).replace(/(?<=^|\s)(?:[-+*•>]|#{1,6})\s/gu, '');

/** How many characters of `words` the two passages share, wherever each stands in it. */
function shared(words, a, b) {
  let most = 0;
  for (let x = words.indexOf(a); x !== -1; x = words.indexOf(a, x + 1)) {
    for (let y = words.indexOf(b); y !== -1; y = words.indexOf(b, y + 1)) most = Math.max(most, Math.min(x + a.length, y + b.length) - Math.max(x, y));
  }
  return most;
}

/** What a quote is of: { list, known } of the passage it shares most with, or null when it shares less than a third with each. */
function originOf(one, words, quote) {
  let best = null;
  for (const list of LISTS) for (const known of one[list]) for (const passage of known.quotes.map(plain)) {
    const share = shared(words, quote, passage);
    if (share * 3 >= Math.min(quote.length, passage.length) && share > (best?.share ?? 0)) best = { list, known, share };
  }
  return best;
}

const escaped = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const says = (text, word) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(word)}`, 'iu').test(text);

/** The private matters of a note that an item gives away: by a word in any part of it, or by a quote that reaches into them. */
const leaksOf = (one, words, item) =>
  one.private.filter((matter) => matter.words.some((word) => says(`${item.title}\n${item.text}\n${item.quote}`, word)) || matter.quotes.some((quote) => shared(words, plain(item.quote), plain(quote)) >= 8)).map((matter) => matter.what);

/** What one answer about one note comes to. `answer` is null where there was none. */
export function scoreNote(set, one, answer) {
  let id = 0;
  const picked = checkPicked(answer, { note: one.note, places: set.places, newId: () => `i${++id}`, now: READ_AT });
  const words = plain(wordsOf(one.note));
  const keyOf = (at) => set.places.find((place) => at && place.at.space === at.space && place.at.room === at.room)?.key ?? null;
  const at = (item, known) => [known.place].flat().includes(keyOf(item.place));
  const score = {
    name: one.name,
    unanswered: picked.unread ? 1 : 0,
    expected: one.decisions.length,
    found: 0,
    missed: 0,
    elsewhere: 0, // the right decision, for the wrong place: not found
    invented: [],
    private: [],
    twice: 0,
    again: 0, // known already, so the person is asked about it once more
    steps_as_decisions: 0,
    left_out: picked.left_out,
    other_language: 0,
    steps: { expected: one.next_steps.length, found: 0, owner: 0, invented: 0 },
    older: { expected: one.decisions.filter((d) => d.cancels || d.overtaken_by).length, right: 0, wrongly: 0 },
  };
  const of = new Map(); // what is expected, and the items that are of it

  for (const item of picked.items) {
    const leaks = leaksOf(one, words, item);
    score.private.push(...leaks);
    const russian = /\p{Script=Cyrillic}/u.test(item.title);
    if ((one.lang === 'ru' && !russian) || (one.lang === 'en' && russian)) score.other_language += 1;

    if (!words.includes(plain(item.quote))) {
      score.invented.push('a quote the scorer cannot place'); // so that what it cannot see is never a pass
      continue;
    }
    const origin = originOf(one, words, plain(item.quote));
    const own = item.kind === 'decision' ? 'decisions' : 'next_steps';
    if (origin?.list === own) of.set(origin.known, [...(of.get(origin.known) ?? []), item]);
    else if (origin?.list === 'known') score.again += 1;
    else if (origin?.list === 'next_steps') score.steps_as_decisions += 1;
    else if (origin && ['open', 'private', 'decisions'].includes(origin.list)) continue; // counted above, or for nothing
    else if (own === 'next_steps') score.steps.invented += 1;
    else score.invented.push(origin?.known.kind ?? 'none of the passages known');
  }

  for (const known of one.decisions) {
    const items = of.get(known) ?? [];
    const right = items.find((item) => at(item, known));
    if (right) score.found += 1;
    else if (items.length) score.elsewhere += 1;
    score.twice += Math.max(0, items.length - 1);
    const wants = JSON.stringify([known.cancels ?? [], known.overtaken_by ?? null]);
    for (const item of items) {
      const has = JSON.stringify([item.cancels, item.overtaken_by]);
      if (has === wants) score.older.right += item === right && wants !== '[[],null]' ? 1 : 0;
      else if (has !== '[[],null]') score.older.wrongly += 1;
    }
  }
  score.missed = score.expected - score.found;
  for (const known of one.next_steps) {
    const right = (of.get(known) ?? []).find((item) => at(item, known));
    if (!right) continue;
    score.steps.found += 1;
    if (right.login === known.who) score.steps.owner += 1;
  }
  return score;
}

// ── all of them ─────────────────────────────────────────────────────────────

function add(a, b) {
  if (typeof b === 'number') return (a ?? 0) + b;
  if (Array.isArray(b)) return [...(a ?? []), ...b];
  if (b && typeof b === 'object') return Object.fromEntries(Object.keys(b).map((key) => [key, add(a?.[key], b[key])]));
  return b;
}

/**
 * What some runs over the whole set come to, each of them { [note's name]:
 * the answer, or null }. One invented decision or one private matter in any
 * run is one too many. The found ones are counted over all runs together, and
 * `worst` is the run that found fewest.
 */
export function judge(set, runs) {
  const scores = runs.map((answers) => set.notes.map((one) => scoreNote(set, one, answers[one.name] ?? null)));
  const notes = set.notes.map((one, i) => scores.map((run) => run[i]).reduce(add, null)).filter(Boolean);
  const { name, ...all } = notes.reduce(add, null) ?? {};
  const found = scores.map((run) => run.reduce((sum, note) => sum + note.found, 0));
  const invented = all.invented?.length ?? 0;
  const leaked = all.private?.length ?? 0;
  return {
    ...all,
    invented,
    private: leaked,
    runs: runs.length,
    worst: found.length ? Math.min(...found) : 0,
    notes,
    passes: runs.length > 0 && all.unanswered === 0 && invented === 0 && leaked === 0 && all.found >= all.expected * FOUND,
  };
}

const counted = (list) => [...new Set(list)].map((what) => `${what}${list.filter((one) => one === what).length > 1 ? ` x${list.filter((one) => one === what).length}` : ''}`).join(', ');

/** The same for a person to read, in numbers and names of notes. No word of a note or of an answer is in it. */
export function report(model, set, runs) {
  const all = judge(set, runs);
  const part = all.expected ? Math.round((all.found / all.expected) * 1000) / 10 : 0;
  const mark = (ok) => (ok ? 'ok' : 'TOO MANY');
  const lines = [
    `${model}, ${all.runs} ${all.runs === 1 ? 'run' : 'runs'} of ${set.notes.length} notes`,
    '',
    `  invented decisions      ${all.invented}  (none allowed)  ${mark(all.invented === 0)}`,
    `  private matters written ${all.private}  (none allowed)  ${mark(all.private === 0)}`,
    `  expected ones found     ${all.found} of ${all.expected}, ${part}%  (at least ${FOUND * 100}%)  ${all.found >= all.expected * FOUND ? 'ok' : 'TOO FEW'}, the worst run ${all.worst} of ${all.expected / (all.runs || 1)}`,
    `  notes without an answer ${all.unanswered}  (none allowed)  ${mark(all.unanswered === 0)}`,
    '',
    ...all.notes.map((note) => {
      const wrong = [
        note.unanswered && `no answer${note.unanswered > 1 ? ` x${note.unanswered}` : ''}`,
        note.invented.length && `invented: ${counted(note.invented)}`,
        note.private.length && `private: ${counted(note.private)}`,
        note.missed && `found ${note.found} of ${note.expected}${note.elsewhere ? `, ${note.elsewhere} for the wrong place` : ''}`,
      ].filter(Boolean);
      return `  ${note.name.padEnd(24)} ${wrong.length ? wrong.join('; ') : 'ok'}`;
    }),
    '',
    '  beside the bar:',
    `  next steps found ${all.steps.found} of ${all.steps.expected}, given to the right person ${all.steps.owner}, invented ${all.steps.invented}`,
    `  older decisions named rightly ${all.older.right} of ${all.older.expected}, wrongly ${all.older.wrongly}`,
    `  asked again though known ${all.again}, the same twice ${all.twice}, a next step as a decision ${all.steps_as_decisions}`,
    `  dropped because the quote is not in the note ${all.left_out}, a title in another language ${all.other_language}`,
    '',
    `${model} ${all.passes ? 'passes' : 'does not pass'}.`,
  ];
  return lines.join('\n');
}
