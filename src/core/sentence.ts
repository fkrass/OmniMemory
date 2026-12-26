/**
 * Facts as sentences for people: "You prefer brief answers" instead of "User prefers brief answers".
 *
 * Assistants choose the words of a relationship freely, so this cannot know all of them. It only
 * makes a sentence when it recognizes the words, and otherwise "Your time zone: CET", which is always
 * right.
 */

import { nameKey } from '../search/text.js';

/** "she prefers" and "you prefer". Only words that are no nouns, such as "works" but not "plans". */
const VERBS: Record<string, string> = { is: 'are', was: 'were', has: 'have', does: 'do' };
for (const verb of (
  'attend avoid believe belong build buy collect commute contain cook create decide depend deploy ' +
  'dislike drink drive earn eat enjoy expect follow go grow hate hold include install keep know lead ' +
  'learn like listen live love maintain make manage meet move need offer open own pay play prefer ' +
  'produce provide read receive recommend remember replace require ride run sell send serve sing ' +
  'sleep speak spend start store study suffer supply support take teach think travel trust use visit ' +
  'want watch wear wish work write'
).split(' ')) {
  VERBS[verb === 'go' ? 'goes' : /(ch|sh)$/.test(verb) ? `${verb}es` : `${verb}s`] = verb;
}
VERBS.studies = 'study';
delete VERBS.studys;

/** Used with "are" or "is": "allergic to", "interested in". */
const STATES = new Set(
  'afraid allergic based called good bad interested located married named related responsible'.split(
    ' '
  )
);
const PAST = new Set(
  'became began bought built chose did found gave got had left lost made met moved said sold started was went won wrote'.split(
    ' '
  )
);

export interface FactParts {
  entity: string;
  relationship: string;
  value: string;
}

export function factSentence({ entity, relationship, value }: FactParts): string {
  const isUser = nameKey(entity) === 'user';
  const words = relationship.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const [first, ...others] = words.split(' ');
  const word = first.toLowerCase();
  const rest = [...others, value].join(' ');
  const who = isUser ? 'You' : entity;

  if (VERBS[word]) return `${who} ${isUser ? VERBS[word] : first} ${rest}`;
  // "born in" is about the past, "based in" is not.
  if (word === 'born') return `${who} ${isUser ? 'were' : 'was'} ${words} ${value}`;
  if (STATES.has(word)) return `${who} ${isUser ? 'are' : 'is'} ${words} ${value}`;
  if (PAST.has(word) || (/^[a-z]{3,}ed$/.test(word) && others.length > 0)) {
    return `${who} ${words} ${value}`;
  }
  // An empty relationship name cannot happen, but one in another language can.
  return isUser ? `Your ${words}: ${value}` : `${entity}, ${words}: ${value}`;
}
