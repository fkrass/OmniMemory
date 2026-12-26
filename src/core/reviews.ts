/**
 * What the user is asked about something that waits, and what each answer does.
 *
 * The same questions are shown as a card in the chat, as a dialog of the assistant's program, or on
 * the approval page.
 */

import { factSentence } from './sentence.js';
import type { SavedItem } from './types.js';
import { InvalidInputError, type Vault } from './vault.js';

export interface Choice {
  id: string;
  label: string;
  /** How a button for it looks. */
  style: 'main' | 'normal' | 'danger';
}

export interface Review {
  id: string;
  kind: 'fact' | 'note' | 'document' | 'deletion';
  question: string;
  /** What it is about, first line by line, then in small print. */
  lines: string[];
  details: string[];
  /** How a document begins. */
  preview?: string;
  /** Whether OmniMemory read this file itself, so that the assistant does not know its text. */
  isFile?: boolean;
  /** The value of a fact, which the user can correct before it is saved. */
  editable?: string;
  /** The first one is what most people want. The last one always says no. */
  choices: Choice[];
}

export type Outcome =
  | { status: 'saved'; id: string }
  | { status: 'rejected' }
  | { status: 'deleted'; count: number }
  /** Someone has decided it in the meantime, for example on the approval page. */
  | { status: 'gone' };

const PREVIEW_LENGTH = 400;
const NO: Choice = { id: 'reject', label: 'Do not save', style: 'normal' };
const KINDS = {
  original: 'the original file',
  copy: 'full text, copied by the assistant',
  'key points': 'only the key points',
};
const ITEM_NAMES: Record<SavedItem['kind'], string> = {
  fact: '',
  note: 'Work note: ',
  document: 'Document: ',
};

const shorten = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;

/** Null if it is no longer waiting. */
export async function getReview(vault: Vault, id: string): Promise<Review | null> {
  const note = vault.getNotesToReview().find((proposal) => proposal.id === id);
  if (note) {
    const texts = (part: string, label: string) =>
      note.note.parts
        .filter((memory) => memory.note?.part === part)
        .map((memory) => `${label}${memory.value}`);
    return {
      id,
      kind: 'note',
      question: `Save this work note in OmniMemory?`,
      lines: [note.note.title, ...texts('result', '')],
      details: [
        `Project: ${note.note.project}`,
        ...texts('decision', 'Decided: '),
        ...texts('open', 'Still to do: '),
        ...texts('file', 'File: '),
        ...note.done.map((item) => `Finishes: ${item.value}`),
      ],
      choices: [{ id: 'save', label: 'Save', style: 'main' }, NO],
    };
  }

  const waiting = vault.getDocumentsToReview().find((proposal) => proposal.id === id);
  if (waiting) {
    const { document, text, older } = waiting;
    return {
      id,
      kind: 'document',
      question: 'Save this document in OmniMemory?',
      lines: [document.title, document.about],
      details: [
        `This is ${KINDS[document.kind]}, ${document.length.toLocaleString('en')} characters`,
        `Project: ${document.project}`,
        ...(document.location ? [`From: ${document.location}`] : []),
      ],
      preview: shorten(text.replace(/\s+/g, ' '), PREVIEW_LENGTH),
      isFile: document.kind === 'original',
      choices: older.length
        ? [
            { id: 'replace', label: 'Save and delete the older version', style: 'main' },
            { id: 'save', label: 'Save and keep both', style: 'normal' },
            NO,
          ]
        : [{ id: 'save', label: 'Save', style: 'main' }, NO],
    };
  }

  const deletion = vault.getDeletionsToReview().find((proposal) => proposal.id === id);
  if (deletion) {
    return {
      id,
      kind: 'deletion',
      question: 'Delete this from OmniMemory? This cannot be undone.',
      lines: deletion.items.map((item) => ITEM_NAMES[item.kind] + item.text),
      details: [],
      choices: [
        { id: 'delete', label: 'Delete', style: 'danger' },
        { id: 'reject', label: 'Keep it', style: 'normal' },
      ],
    };
  }

  const fact = (await vault.getProposalsToReview()).find((proposal) => proposal.id === id);
  if (!fact) return null;
  const save: Choice = {
    id: 'save',
    label: ['Save', 'Save and keep both'][fact.similar.length] ?? 'Save and keep all',
    style: fact.similar.some(({ suggested }) => suggested) ? 'normal' : 'main',
  };
  // What the assistant marked as outdated goes together, because it means one change.
  const suggested = fact.similar.filter((memory) => memory.suggested);
  const groups = [
    ...(suggested.length > 0 ? [suggested] : []),
    ...fact.similar.filter((memory) => !memory.suggested).map((memory) => [memory]),
  ];
  const replace = groups.map(
    (group): Choice => ({
      id: `replace:${group.map((memory) => memory.id).join(',')}`,
      label: `Save and replace “${group.map((memory) => shorten(factSentence(memory), 80)).join('”, “')}”`,
      style: group[0].suggested ? 'main' : 'normal',
    })
  );
  return {
    id,
    kind: 'fact',
    question: 'Save this in OmniMemory?',
    lines: [factSentence(fact.memory)],
    details: [],
    editable: fact.memory.value,
    choices: suggested.length > 0 ? [...replace, save, NO] : [save, ...replace, NO],
  };
}

/** Do what the user chose. `value` is the corrected value of a fact. */
export function applyChoice(vault: Vault, id: string, choice: string, value?: string): Outcome {
  if (choice === 'reject') return vault.reject(id) ? { status: 'rejected' } : { status: 'gone' };
  if (choice === 'delete') {
    const count = vault.approveDeletion(id);
    return count === null ? { status: 'gone' } : { status: 'deleted', count };
  }
  const [action, list = ''] = choice.split(':');
  if (action !== 'save' && action !== 'replace') {
    throw new InvalidInputError(`Unknown choice: ${choice}`);
  }
  // Never as a side effect of "save": a deletion has a choice of its own.
  if (vault.getDeletionsToReview().some((proposal) => proposal.id === id)) {
    throw new InvalidInputError('This is a deletion');
  }
  if (value !== undefined) vault.editProposal(id, value);
  const note = vault.getNotesToReview().find((proposal) => proposal.id === id);
  const saved =
    vault.approve(id, list.split(',').filter(Boolean)) ??
    vault.approveNote(
      id,
      note?.done.map((item) => item.id)
    ) ??
    vault.approveDocument(id, action === 'replace');
  return saved ? { status: 'saved', id: saved.id } : { status: 'gone' };
}
