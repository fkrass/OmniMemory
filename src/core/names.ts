/**
 * Finds different names that probably mean the same thing, such as "Atlas" and "Project Atlas".
 * Facts are linked by name, so these would stay unconnected. Only the user can confirm it.
 */

import { nameKey } from '../search/text.js';

export interface KnownName {
  key: string;
  name: string;
  /** How many facts use it. */
  facts: number;
  /** Whether a fact is about it. Otherwise it only appears as a value. */
  isEntity: boolean;
}

export interface NamePair {
  name: string;
  /** The name to keep, usually the longer one. */
  target: string;
}

const MAX_WORDS = 5;
/** "Anna" fits "Anna Klein", "Anna Tan" and "Anna Weber", so it says nothing about any of them. */
const MAX_MATCHES = 2;
const MAX_EXTRA_WORDS = 2;
/** Words that say what kind of thing it is. Alone they are not a name. */
const KINDS = new Set(
  (
    'app area client company customer department firm group office partner product project ' +
    'server site supplier system team user website kunde projekt firma'
  ).split(' ')
);

const wordsOf = (key: string) => key.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const squash = (key: string) => wordsOf(key).join('');

function isPartOf(short: string[], long: string[]): boolean {
  const extra = long.length - short.length;
  if (extra < 1 || extra > MAX_EXTRA_WORDS) return false;
  for (let start = 0; start <= extra; start++) {
    if (!short.every((word, i) => long[start + i] === word)) continue;
    const rest = [...long.slice(0, start), ...long.slice(start + short.length)];
    // "Atlas" and "Atlas 2" are more likely two versions than one thing.
    return !rest.some((word) => /\p{N}/u.test(word));
  }
  return false;
}

export function findSameNames(known: KnownName[]): NamePair[] {
  const names = known
    .map((entry) => ({ ...entry, words: wordsOf(entry.key) }))
    .filter(
      ({ key, words }) =>
        squash(key).length >= 3 &&
        words.length <= MAX_WORDS &&
        !words.every((word) => KINDS.has(word))
    );
  const pairs: NamePair[] = [];

  const bySpelling = new Map<string, typeof names>();
  const byWord = new Map<string, typeof names>();
  const add = (map: Map<string, typeof names>, key: string, entry: (typeof names)[number]) =>
    map.set(key, [...(map.get(key) ?? []), entry]);
  for (const entry of names) {
    add(bySpelling, squash(entry.key), entry);
    for (const word of new Set(entry.words)) add(byWord, word, entry);
  }

  for (const group of bySpelling.values()) {
    const [keep, ...others] = [...group].sort((a, b) => b.facts - a.facts);
    for (const other of others) {
      if (keep.isEntity || other.isEntity) pairs.push({ name: other.name, target: keep.name });
    }
  }
  for (const short of names) {
    const longer = (byWord.get(short.words[0]) ?? []).filter((long) =>
      isPartOf(short.words, long.words)
    );
    if (longer.length > MAX_MATCHES) continue;
    for (const long of longer) {
      if (short.isEntity || long.isEntity) pairs.push({ name: short.name, target: long.name });
    }
  }
  return pairs.filter((pair) => nameKey(pair.name) !== nameKey(pair.target));
}
