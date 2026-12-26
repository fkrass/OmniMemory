import { describe, expect, it } from 'vitest';
import { anyWordExpression, codeExpression, factText, nameKey, toSearchText } from './text.js';

describe('nameKey', () => {
  it('treats spelling variants of a name as the same', () => {
    expect(nameKey('  Project_Atlas ')).toBe(nameKey('project  atlas'));
    expect(nameKey('Ｐｒｏｊｅｃｔ Atlas')).toBe('project atlas');
  });

  it('keeps different names apart', () => {
    expect(nameKey('Project Atlas')).not.toBe(nameKey('Atlas'));
  });
});

describe('search text', () => {
  it('reads a fact as a sentence', () => {
    expect(factText({ entity: 'User', relationship: 'lives_in', value: 'London' })).toBe(
      'User lives in London'
    );
  });

  it('separates the words of scripts without spaces', () => {
    expect(toSearchText('用户住在新加坡').trim().split(/\s+/).length).toBeGreaterThan(1);
  });
});

describe('anyWordExpression', () => {
  it('drops words that carry no meaning', () => {
    expect(anyWordExpression('which database does the project use?')).toBe(
      '"database" OR "project" OR "use"'
    );
    expect(anyWordExpression('what is it?')).toBeNull();
  });

  it('cannot be used to inject search operators', () => {
    expect(anyWordExpression('a" OR id:* NEAR(')).toBe('"id" OR "near"');
  });
});

describe('codeExpression', () => {
  it('finds invoice numbers, addresses and dates', () => {
    expect(codeExpression('is INV-2041 paid?')).toBe('"INV-2041"');
    expect(codeExpression('who has 10.0.4.17')).toBe('"10.0.4.17"');
  });

  it('ignores plain words and short numbers', () => {
    expect(codeExpression('the 3 best cars of 99')).toBeNull();
  });
});
