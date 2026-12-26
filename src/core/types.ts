/**
 * Core type definitions for OmniMemory
 */

export interface Memory {
  id: string;
  entity: string;
  relationship: string;
  value: string;
  confidence: number;
  /** Which client wrote this fact (e.g. "claude-ai", "api"). */
  source: string;
  timestamp: Date;
  /** Set once the fact is outdated. It is kept as history and no longer recalled. */
  endedAt?: Date;
  /** The fact that took its place. Not set for a task that was finished. */
  replacedBy?: string;
  /** Set when the fact is part of a work note. */
  note?: { id: string; title: string; part: NotePart };
}

export type NotePart = 'result' | 'decision' | 'open' | 'file';

/** What a caller provides to save a piece of work. */
export interface WorkNoteInput {
  title: string;
  /** What the work belongs to. Links the note with everything else about it. */
  project?: string;
  result: string;
  decisions?: Array<{ what: string; why?: string }>;
  /** What is left to do. */
  open?: string[];
  /** Names, paths or links. Never the contents, which would soon be out of date. */
  files?: Array<{ path: string; about?: string }>;
  /** Ids of open items from earlier notes that this work finished. */
  done?: string[];
  source?: string;
}

/**
 * A piece of work. Each part is stored as a fact of its own, because one vector for a long text
 * blurs its details: a question about an open item would not find it.
 */
export interface WorkNote {
  id: string;
  title: string;
  project: string;
  source: string;
  timestamp: Date;
  parts: Memory[];
}

/** A work note waiting for the user to approve or reject it. */
export interface ProposedNote {
  id: string;
  note: WorkNote;
  createdAt: Date;
  /** Ids of open items that the note says are finished. The user decides. */
  done: string[];
}

/**
 * How much a saved document can be relied on: the file itself, its full text as an assistant passed
 * it on, or only what an assistant found important.
 */
export type DocumentKind = 'original' | 'copy' | 'key points';

export interface StoredDocument {
  id: string;
  title: string;
  /** What it belongs to. Links it with the facts and work notes of the same project. */
  project: string;
  /** What it is and what it is good for. */
  about: string;
  kind: DocumentKind;
  /** Path, link or name of the original. Can be empty. */
  location: string;
  /** Number of characters. */
  length: number;
  source: string;
  timestamp: Date;
}

/** What an assistant provides to save a document: the path of a file, or text. */
export interface DocumentInput {
  title?: string;
  project?: string;
  about: string;
  path?: string;
  text?: string;
  /** Whether `text` is the full document, word for word. */
  complete?: boolean;
  location?: string;
  source?: string;
}

/** A document waiting for the user to approve or reject it. */
export interface ProposedDocument {
  id: string;
  document: StoredDocument;
  text: string;
  createdAt: Date;
  /** Ids of saved documents that this one could take the place of. The user decides. */
  replaces: string[];
}

/** Something that an assistant wants to delete. The text is looked up when it is shown. */
export interface ProposedDeletion {
  id: string;
  /** Ids of facts, work notes and documents. */
  ids: string[];
  source: string;
  createdAt: Date;
}

export type SavedKind = 'fact' | 'note' | 'document';

/** One saved thing, in a few words for the user. */
export interface SavedItem {
  id: string;
  kind: SavedKind;
  text: string;
}

/** What an assistant read, or what was saved for it, for the list in the dashboard. */
export interface Activity {
  time: Date;
  /** Name of the program, as it calls itself. */
  source: string;
  action: 'saved' | 'read';
  /** Without what was deleted since. */
  items: SavedItem[];
}

/**
 * What happens when an assistant wants to save something.
 * ask: the user decides first. show: it is saved right away, and the user can undo it.
 */
export type ApprovalMode = 'ask' | 'show';

/** A part of a document that fits a question. */
export interface FoundPassage {
  document: StoredDocument;
  /** The headings above it, such as "Page 4". */
  place: string;
  text: string;
  /** Its number in the document, to read on from there. */
  position: number;
}

/** An older fact that a new one might make outdated. */
export interface SimilarMemory extends Memory {
  /** Whether the AI said that the new fact replaces this one. */
  suggested: boolean;
}

/** What a caller provides to remember something. The vault adds id and timestamp. */
export interface MemoryInput {
  entity: string;
  relationship: string;
  value: string;
  confidence?: number;
  source?: string;
}

/** The three parts of a fact that the user can correct. */
export type FactText = Pick<Memory, 'entity' | 'relationship' | 'value'>;

/** A fact waiting for the user to approve or reject it. */
export interface ProposedMemory {
  id: string;
  memory: Memory;
  createdAt: Date;
  /** Ids of older facts that the AI says are outdated by this one. The user decides. */
  replaces: string[];
}

/** Filters narrow the results. Names are compared without regard to case, spaces or underscores. */
export interface MemoryFilter {
  entity?: string;
  relationship?: string;
}

export interface MemoryQuery extends MemoryFilter {
  semantic?: string;
  limit?: number;
}

/** A fact found by following a shared name from one of the direct results. */
export interface ConnectedMemory extends Memory {
  /** The name that links this fact to a direct result. */
  via: string;
}

export interface RecallResult {
  memories: Memory[];
  connected: ConnectedMemory[];
  passages: FoundPassage[];
  /** Set when the results are limited in a way the caller should know about. */
  notice?: string;
}

/** What the user said about two names. */
export interface NameLink {
  name: string;
  target: string;
  /** True = one thing, false = two different things. */
  same: boolean;
}

export interface BackupStatus {
  /** When the memories were last exported, or null if never. */
  lastExport: Date | null;
  /** Whether to remind the user: there is something to save, and no recent backup. */
  due: boolean;
}

/** A database file from before an upgrade or a repair. It still has facts deleted since then. */
export interface OldCopy {
  path: string;
  bytes: number;
  saved: Date;
}

export interface VaultStats {
  /** Current facts, including the parts of work notes, without the outdated ones. */
  totalMemories: number;
  /** Outdated facts, kept as history. */
  replacedMemories: number;
  workNotes: number;
  documents: number;
  /** Parts of documents, and how many of them have a vector for the current model. */
  passages: number;
  indexedPassages: number;
  /** Facts that already have a vector for the current model. */
  indexedMemories: number;
  pendingProposals: number;
}
