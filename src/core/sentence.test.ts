import { describe, expect, it } from 'vitest';
import { factSentence } from './sentence.js';

describe('facts as sentences', () => {
  it.each([
    ['User', 'prefers', 'brief answers', 'You prefer brief answers'],
    ['user', 'lives_in', 'Toronto', 'You live in Toronto'],
    ['User', 'is', 'a designer', 'You are a designer'],
    ['User', 'has', 'two children', 'You have two children'],
    ['User', 'watches', 'old films', 'You watch old films'],
    ['User', 'studies', 'law', 'You study law'],
    ['User', 'allergic_to', 'peanuts', 'You are allergic to peanuts'],
    ['User', 'born_in', 'Helsinki', 'You were born in Helsinki'],
    ['User', 'moved_to', 'Berlin', 'You moved to Berlin'],
    ['User', 'timezone', 'CET', 'Your timezone: CET'],
    ['User', 'hobbies', 'chess', 'Your hobbies: chess'],
    ['User', 'memory_policy', 'strict', 'Your memory policy: strict'],
    ['Project Atlas', 'uses', 'PostgreSQL', 'Project Atlas uses PostgreSQL'],
    ['Mina', 'allergic_to', 'nuts', 'Mina is allergic to nuts'],
    ['Project Atlas', 'deadline', '15 March', 'Project Atlas, deadline: 15 March'],
    ['Anna Klein', 'wohnt in', 'Hamburg', 'Anna Klein, wohnt in: Hamburg'],
    ['王伟', '居住在', '北京', '王伟, 居住在: 北京'],
  ])('%s %s %s', (entity, relationship, value, sentence) => {
    expect(factSentence({ entity, relationship, value })).toBe(sentence);
  });
});
