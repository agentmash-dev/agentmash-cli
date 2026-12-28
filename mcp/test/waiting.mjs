// What waits for the person's yes on a machine of the tests: the contract's own two items, or others, put there with
// the functions a pass over meetings uses, so that a home here is one of a person with a note-taker connected.

import { answer, keepRecord, saveSignIn, waiting } from '../../hooks/meetings.mjs';
import { example } from './contract.mjs';

const [first, second] = example('waiting').items;
export const MEETING = first.meeting;
export const D9 = example('decisions-answer').items[2];
export const D14 = example('save-answer').decisions[0].decision;
/** D-9 as it was before D-14 took its place. */
export const HOLDING = { ...D9, status: 'active', cancelled: null };

const plain = ({ meeting, found_at, ...item }) => item;
/** "One plan on the pricing page", for everyone, in place of D-9; and with `more`, another one like it. */
export const decision = (more = {}) => ({ ...structuredClone(plain(first)), ...more });
/** "Shorten the pricing page", for alice, of that decision. */
export const step = (more = {}) => ({ ...structuredClone(plain(second)), ...more });

/** One home at a time: which one is meant is this process's environment. */
export const inHome = async (home, work) => {
  const before = process.env.AGENTMASH_HOME;
  process.env.AGENTMASH_HOME = home;
  try {
    return await work();
  } finally {
    if (before === undefined) delete process.env.AGENTMASH_HOME;
    else process.env.AGENTMASH_HOME = before;
  }
};

/** Puts `items` of one meeting into `home`. A second call with the same `id` is that meeting read again. */
export const keepWaiting = (home, items, { id = 'm1', meeting = {}, left_out = 0, rooms = { rm_0123456789: 'sp_acmegrowth000000000000' } } = {}) =>
  inHome(home, async () => {
    // a sign-in that has ended, so that nothing here ever calls a note-taker
    await saveSignIn('granola', { server: 'http://127.0.0.1:1/mcp', ended_at: '2026-12-27T00:00:00.000Z' });
    const at = { ...MEETING, ...meeting };
    // an item waits seven days, whatever day these tests run on
    const found_at = new Date().toISOString();
    keepRecord('granola', { id, at: at.at, words: 'hash', tries: 0, meeting: at, rooms, items: items.map((item) => ({ found_at, ...item })), left_out });
  });

/** The items that still wait in `home`, by id. */
export const stillWaiting = (home) => inHome(home, () => waiting().items.map((item) => item.item));
/** The person answered somewhere else. */
export const answeredElsewhere = (home, answered) => inHome(home, () => answer(answered));
