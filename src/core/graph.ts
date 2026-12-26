/**
 * The knowledge graph: names are nodes, and each fact is an edge from its entity to its value.
 * "User works_on Project Atlas" and "Project Atlas uses PostgreSQL" are linked by "Project Atlas".
 *
 * It is read straight from the facts table, so it is always up to date.
 */

import type { SqliteStore } from '../persistence/sqlite-store.js';
import type { ConnectedMemory, Memory } from './types.js';

/** A name with more facts than this links almost everything, so following it says nothing. */
const HUB_SIZE = 25;
/** Nearly every fact is about the user, whatever the vault's size. */
const USER_KEY = 'user';
/** How many of the direct results to follow links from. */
const SEEDS = 8;
/** Upper limit for one lookup, to keep replies readable. */
const MAX_RELATED = 100;

export interface RelatedFact extends Memory {
  /** Number of steps from the name that was looked up. */
  distance: number;
}

export interface RelatedResult {
  facts: RelatedFact[];
  /** Existing names that contain the text, when nothing has exactly that name. */
  suggestions: string[];
}

function linkedFacts(store: SqliteStore, key: string): Memory[] {
  if (!key || key === USER_KEY) return [];
  // A project soon has more note parts than facts. Search finds those directly.
  const facts = store.factsNaming(key).filter((fact) => !fact.note);
  return facts.length > HUB_SIZE ? [] : facts;
}

/** Everything known about a name, following shared names for up to `depth` steps. */
export function relatedFacts(store: SqliteStore, name: string, depth: number): RelatedResult {
  const start = store.keyOf(name);
  const found = new Map<string, RelatedFact>();
  const visited = new Set([start]);
  let frontier = [start];

  for (let distance = 1; distance <= depth && frontier.length > 0; distance++) {
    const next: string[] = [];
    for (const key of frontier) {
      const facts = key === start ? store.factsNaming(key) : linkedFacts(store, key);
      for (const fact of facts) {
        if (found.has(fact.id)) continue;
        if (found.size >= MAX_RELATED) return { facts: [...found.values()], suggestions: [] };
        found.set(fact.id, { ...fact, distance });
        for (const neighbor of [store.keyOf(fact.entity), store.keyOf(fact.value)]) {
          if (visited.has(neighbor)) continue;
          visited.add(neighbor);
          next.push(neighbor);
        }
      }
    }
    frontier = next;
  }

  const facts = [...found.values()];
  return { facts, suggestions: facts.length === 0 && start ? store.similarNames(start, 5) : [] };
}

function similarityOfChain(first: Float32Array, second: Float32Array, query: Float32Array): number {
  let dot = 0;
  let norm = 0;
  for (let i = 0; i < query.length; i++) {
    const sum = first[i] + second[i];
    dot += sum * query[i];
    norm += sum * sum;
  }
  return norm === 0 ? 0 : dot / Math.sqrt(norm);
}

/**
 * Facts one step away from the direct results, for questions that need two facts
 * ("which database does the user's project use?").
 *
 * With a query vector, a linked fact is ranked by how well the pair of facts, read together,
 * answers the question. Without one, facts linked to the best results come first.
 */
export function connectedFacts(
  store: SqliteStore,
  direct: Memory[],
  limit: number,
  query?: { vector: Float32Array; model: string }
): ConnectedMemory[] {
  const directIds = new Set(direct.map((fact) => fact.id));
  const candidates: Array<{ seed: Memory; fact: ConnectedMemory }> = [];
  const linksByKey = new Map<string, Memory[]>();

  for (const seed of direct.slice(0, SEEDS)) {
    for (const name of [seed.entity, seed.value]) {
      const key = store.keyOf(name);
      if (!linksByKey.has(key)) linksByKey.set(key, linkedFacts(store, key));
      for (const fact of linksByKey.get(key)!) {
        if (!directIds.has(fact.id)) candidates.push({ seed, fact: { ...fact, via: name } });
      }
    }
  }

  let ranked = candidates;
  if (query) {
    const ids = new Set(candidates.flatMap(({ seed, fact }) => [seed.id, fact.id]));
    const vectors = store.vectorsFor([...ids], query.model);
    const score = ({ seed, fact }: { seed: Memory; fact: Memory }): number => {
      const first = vectors.get(seed.id);
      const second = vectors.get(fact.id);
      return first && second ? similarityOfChain(first, second, query.vector) : -1;
    };
    ranked = candidates
      .map((candidate) => ({ candidate, score: score(candidate) }))
      .sort((a, b) => b.score - a.score)
      .map((item) => item.candidate);
  }

  const unique = new Map<string, ConnectedMemory>();
  for (const { fact } of ranked) {
    if (unique.size >= limit) break;
    if (!unique.has(fact.id)) unique.set(fact.id, fact);
  }
  return [...unique.values()];
}
