/**
 * The answers of the setup as options, so that an assistant can run it.
 * The installer checks them before it downloads anything, so this file needs no other package.
 */

import { parseArgs } from 'node:util';

export const CLIENT_IDS = ['claude-desktop', 'claude-code', 'codex', 'gemini'] as const;
export type ClientId = (typeof CLIENT_IDS)[number];

export interface Answers {
  /** Do not ask. What is not given gets its default. */
  yes: boolean;
  approval?: 'ask' | 'show';
  search?: 'meaning' | 'keywords';
  connect?: ClientId[];
}

export const SETUP_HELP = `  --yes                        Do not ask, use the defaults for what is not given
  --approval ask|show          ask: the user approves first (default). show: saved right away, with undo
  --search meaning|keywords    meaning downloads a search model of about 206 MB (default)
  --connect <list>|none        ${CLIENT_IDS.join(', ')} (default: all that are found)`;

function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[]) {
  if (value === undefined || allowed.includes(value as T)) return value as T | undefined;
  throw new Error(`--${name} must be ${allowed.join(' or ')}, not "${value}"`);
}

export function parseAnswers(args: string[]): Answers {
  const { values } = parseArgs({
    args,
    options: {
      yes: { type: 'boolean', short: 'y', default: false },
      approval: { type: 'string' },
      search: { type: 'string' },
      connect: { type: 'string' },
    },
  });
  return {
    yes: values.yes ?? false,
    approval: oneOf('approval', values.approval, ['ask', 'show']),
    search: oneOf('search', values.search, ['meaning', 'keywords']),
    connect:
      values.connect === 'none'
        ? []
        : values.connect?.split(',').map((id) => oneOf('connect', id.trim(), CLIENT_IDS)!),
  };
}
