// The examples of docs/plans/context/contract.md, by name: what the tools of shared files and decisions are held to.
// server/test/contract-page.test.ts holds the same page to the server's schemas and stubs.

import { readFileSync } from 'node:fs';

const PAGE = readFileSync(new URL('../../docs/plans/context/contract.md', import.meta.url), 'utf8');

/** The JSON under `<!-- example: name -->`. */
export function example(name) {
  const found = new RegExp(`<!-- example: ${name} -->\\n\`\`\`json\\n([\\s\\S]*?)\\n\`\`\``).exec(PAGE);
  if (!found) throw new Error(`contract.md has no example ${name}`);
  return JSON.parse(found[1]);
}

/** A share an example names as "<cx_...>": the one with that id where the page shows it whole. */
export function share(id) {
  const all = [example('share-answer').share, ...['sent', 'received'].flatMap((list) => example('lists-answer')[list].items)];
  return all.find((item) => typeof item === 'object' && item.id === id);
}

/** An example's sentence with its {words} filled in. */
export const filled = (sentence, words) => sentence.replace(/\{(\w+)\}/g, (_, word) => String(words[word]));

/**
 * What a text with days of the examples' year reads like today, as a string or a pattern: a day of another year is said
 * with its year, and from January 2027 on these are.
 */
export function dated(expected) {
  if (expected instanceof RegExp) return new RegExp(dated(expected.source), expected.flags);
  return new Date().getFullYear() === 2026 ? expected : expected.replace(/\b(\d{1,2} December)\b/g, '$1 2026');
}
