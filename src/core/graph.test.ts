import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteStore } from '../persistence/sqlite-store.js';
import { makeMemory, makeTempDir } from '../testing/helpers.js';
import { connectedFacts, relatedFacts } from './graph.js';

describe('knowledge graph', () => {
  let temp: ReturnType<typeof makeTempDir>;
  let store: SqliteStore;

  beforeEach(() => {
    temp = makeTempDir();
    store = new SqliteStore(join(temp.dir, 'test.db'));
    add('User', 'works_on', 'Project Atlas');
    add('project atlas', 'owner', 'Priya');
    add('Priya', 'lives_in', 'Berlin');
    add('User', 'drinks', 'coffee');
  });

  afterEach(() => {
    store.close();
    temp.remove();
  });

  function add(entity: string, relationship: string, value: string): void {
    store.addMemory(makeMemory({ id: `${entity}/${value}`, entity, relationship, value }));
  }

  const values = (facts: Array<{ value: string }>) => facts.map((fact) => fact.value).sort();

  it('finds facts about a name in both directions', () => {
    expect(values(relatedFacts(store, 'User', 1).facts)).toEqual(['Project Atlas', 'coffee']);
    expect(values(relatedFacts(store, 'Project_Atlas', 1).facts)).toEqual([
      'Priya',
      'Project Atlas',
    ]);
  });

  it('follows links step by step', () => {
    const { facts } = relatedFacts(store, 'Project Atlas', 2);
    expect(facts.find((fact) => fact.value === 'Berlin')?.distance).toBe(2);
  });

  it('does not wander from one topic to another through the user', () => {
    expect(values(relatedFacts(store, 'Project Atlas', 3).facts)).not.toContain('coffee');
  });

  it('stops at names that are linked to almost everything', () => {
    for (let i = 0; i < 40; i++) add('Berlin', 'has', `place ${i}`);
    expect(relatedFacts(store, 'Priya', 3).facts).toHaveLength(3);
    expect(relatedFacts(store, 'Berlin', 1).facts).toHaveLength(41);
  });

  it('limits the size of an answer', () => {
    for (let i = 0; i < 150; i++) add('Berlin', 'has', `place ${i}`);
    expect(relatedFacts(store, 'Berlin', 1).facts).toHaveLength(100);
  });

  it('suggests existing names when there is no exact match', () => {
    expect(relatedFacts(store, 'atlas', 1)).toEqual({ facts: [], suggestions: ['project atlas'] });
  });

  it('survives facts that point at each other', () => {
    add('A', 'knows', 'B');
    add('B', 'knows', 'A');
    add('A', 'knows', 'A');
    expect(relatedFacts(store, 'A', 3).facts).toHaveLength(3);
  });

  it('never repeats a direct result as a connected one', () => {
    const direct = store.findMemories({ entity: 'Project Atlas' });
    const connected = connectedFacts(store, direct, 5);
    expect(values(connected)).toEqual(['Berlin', 'Project Atlas']);
  });
});
