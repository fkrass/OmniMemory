import { describe, expect, it } from 'vitest';
import { findSameNames, type KnownName } from './names.js';

const known = (...names: string[]): KnownName[] =>
  names.map((name) => ({ key: name.toLowerCase(), name, facts: 1, isEntity: true }));

const pairs = (...names: string[]) =>
  findSameNames(known(...names)).map(({ name, target }) => `${name} = ${target}`);

describe('findSameNames', () => {
  it('finds a short form of a longer name', () => {
    expect(pairs('Atlas', 'Project Atlas', 'Orion')).toEqual(['Atlas = Project Atlas']);
    expect(pairs('Priya Sharma', 'Priya')).toEqual(['Priya = Priya Sharma']);
  });

  it('finds other spellings, and keeps the one that is used most', () => {
    const names = known('Omni Memory', 'OmniMemory', 'omni-memory');
    names[1].facts = 5;
    expect(findSameNames(names)).toEqual([
      { name: 'Omni Memory', target: 'OmniMemory' },
      { name: 'omni-memory', target: 'OmniMemory' },
    ]);
  });

  it.each([
    [['Project', 'Project Atlas']],
    [['User', 'User Group']],
    [['Atlas', 'Atlas 2']],
    [['Project Atlas', 'Project Orion']],
    [['Anna', 'Anna Klein', 'Anna Tan', 'Anna Weber']],
    [['tea', 'steak']],
    [['Berlin', 'the new office in Berlin near the river']],
    [['CI', 'CI server']],
  ])('does not ask about %s', (names) => {
    expect(pairs(...names)).toEqual([]);
  });

  it('ignores values that no fact is about', () => {
    const names = known('green tea', 'tea').map((name) => ({ ...name, isEntity: false }));
    expect(findSameNames(names)).toEqual([]);
  });
});
