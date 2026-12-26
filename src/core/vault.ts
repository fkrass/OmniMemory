/**
 * The Vault - saving and recalling facts
 */

import { randomUUID } from 'node:crypto';
import { getAdapter } from '../adapters/registry.js';
import type { SqliteStore } from '../persistence/sqlite-store.js';
import type { Embedder } from '../search/embedder.js';
import { readBytes, readPath, titleFromPath } from '../documents/read-file.js';
import { UnreadableFileError } from '../documents/extract.js';
import { cleanText } from '../documents/passages.js';
import { decryptBackup, encryptBackup } from '../persistence/backup.js';
import { deleteOldCopy, findOldCopies } from '../persistence/old-copies.js';
import { factText, nameKey } from '../search/text.js';
import { factSentence } from './sentence.js';
import { findSameNames, type NamePair } from './names.js';
import { connectedFacts, relatedFacts, type RelatedResult } from './graph.js';
import type {
  Activity,
  ApprovalMode,
  BackupStatus,
  DocumentInput,
  DocumentKind,
  FactText,
  FoundPassage,
  Memory,
  MemoryFilter,
  MemoryInput,
  MemoryQuery,
  NameLink,
  NotePart,
  OldCopy,
  ProposedDeletion,
  ProposedDocument,
  ProposedMemory,
  ProposedNote,
  RecallResult,
  SavedItem,
  SimilarMemory,
  StoredDocument,
  VaultStats,
  WorkNote,
  WorkNoteInput,
} from './types.js';

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
/** Facts added to a recall because they are linked to a direct result. */
const CONNECTED_LIMIT = 5;
/** A code found in more facts than this does not identify anything. */
const MAX_CODE_MATCHES = 5;
/** How many facts get_context lists. */
const CONTEXT_LIMIT = 50;
/** How long a search waits for the model to load, and for new facts to be indexed. */
const MODEL_WAIT_MS = 10_000;
const INDEX_WAIT_MS = 5_000;
const INDEX_BATCH = 16;

/** How many older facts are shown as possibly outdated by a new one. */
const SIMILAR_LIMIT = 3;
/**
 * How close an older fact must be. Closeness alone cannot tell "moved to Berlin" (outdates
 * "lives in Toronto") from "speaks English" (goes with "speaks German"), so nothing is replaced
 * without a decision. The AI can judge a longer list. The user only sees the closer ones.
 */
const SIMILAR_FOR_AI = 0.76;
const SIMILAR_FOR_USER = 0.8;

/**
 * How close a fact must be to a question. Measured with the real model, see recall-check.ts:
 * the best fact for unrelated questions is mostly between 0.60 and 0.71, and right answers start
 * at 0.67. So one limit would lose answers or let unrelated facts through. Facts below the first
 * number are left out. If none reaches the second one, the reply says that nothing clearly fits.
 */
const MIN_CLOSENESS = 0.65;
const CLEAR_CLOSENESS = 0.72;

/**
 * How many passages of documents a recall returns, and how close they have to be. Measured like the
 * limits above: right passages mostly start at 0.65, and unrelated questions stay below that.
 */
const PASSAGE_LIMIT = 4;
const MIN_PASSAGE_CLOSENESS = 0.65;
/** About 500 pages. Longer texts take too long to index. */
const MAX_DOCUMENT_LENGTH = 1_000_000;
/** How much of a document an assistant reads at once. */
const READ_LENGTH = 20_000;
/** How many documents get_context lists. */
const RECENT_DOCUMENTS = 5;

/** Work notes are summaries. Longer texts belong in a file that the note points to. */
const MAX_NOTE_TEXT = 1000;
const MAX_NOTE_ITEMS = 20;
/** The user should not have to answer a long list of questions. */
const MAX_NAME_SUGGESTIONS = 3;
/** How many work notes get_context lists. */
const RECENT_NOTES = 5;
/** What a part of a note is called, as the relationship of its fact. */
const PART_LABELS: Record<NotePart, string> = {
  result: 'result',
  decision: 'decided',
  open: 'still to do',
  file: 'file',
};

const INCOGNITO_KEY = 'incognito';
const APPROVAL_KEY = 'approval_mode';
const LAST_EXPORT_KEY = 'last_export';
/** Remind the user of a backup after this long. */
const BACKUP_DUE_MS = 30 * 24 * 60 * 60 * 1000;
export const INCOGNITO_NOTICE = 'Incognito mode is on, so no memories are shared.';
export const NOTHING_FITS_NOTICE = 'No saved fact fits this question.';
export const ONLY_DOCUMENTS_NOTICE =
  'No saved fact clearly fits this question, but parts of saved documents might. See "documents".';
export const WEAK_NOTICE =
  'No saved fact clearly fits this question. These are only the closest ones, so use them only if they really help.';

export interface VaultOptions {
  /** Most facts the vault may hold. 0 = unlimited. */
  factLimit?: number;
  /** What applies until the user chooses in the dashboard or the setup. */
  approvalMode?: ApprovalMode;
  /** Database of version 1.0.0 in the program folder. It was copied and is no longer used. */
  legacyDbPath?: string;
}

/** Keep the first, best-ranked entry of each fact. */
function uniqueById(memories: Memory[]): Memory[] {
  const seen = new Set<string>();
  return memories.filter((memory) => !seen.has(memory.id) && seen.add(memory.id));
}

function requireText(value: unknown, name: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new InvalidInputError(`${name} is required`);
  return text;
}

function requireNoteText(value: unknown, name: string): string {
  const text = requireText(value, name);
  if (text.length > MAX_NOTE_TEXT) {
    throw new InvalidInputError(`${name} is too long (at most ${MAX_NOTE_TEXT} characters)`);
  }
  return text;
}

function requireItems<T>(value: T[] | undefined, name: string): T[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new InvalidInputError(`${name} must be a list`);
  if (value.length > MAX_NOTE_ITEMS) {
    throw new InvalidInputError(`${name} has too many items (at most ${MAX_NOTE_ITEMS})`);
  }
  return value;
}

/** The caller sent something unusable. The message is safe to show. */
export class InvalidInputError extends Error {}

export class Vault {
  private indexing: Promise<void> | null = null;
  private indexingDocuments: Promise<void> | null = null;
  private closed = false;
  /** Vectors of facts that wait for approval, so the approval page does not need the model. */
  private readonly proposalVectors = new Map<string, Float32Array>();

  /** Without an embedder, facts are found by keyword only. */
  constructor(
    private readonly store: SqliteStore,
    private readonly embedder?: Embedder,
    private readonly options: VaultOptions = {}
  ) {}

  get id(): string {
    return this.store.vaultId;
  }

  // ── Saving ───────────────────────────────────────────────────────────────

  private createMemory(input: MemoryInput): Memory {
    const confidence = Number(input.confidence ?? 0.8);
    return {
      id: randomUUID(),
      entity: requireText(input.entity, 'entity'),
      relationship: requireText(input.relationship, 'relationship'),
      value: requireText(input.value, 'value'),
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.8,
      source: input.source?.trim() || 'unknown',
      timestamp: new Date(),
    };
  }

  private checkReplaces(ids: string[]): string[] {
    const unique = [...new Set(ids)];
    const current = new Set(this.store.currentMemories(unique).map((memory) => memory.id));
    const unknown = unique.filter((id) => !current.has(id));
    if (unknown.length > 0) {
      throw new InvalidInputError(`There is no current fact with the id ${unknown.join(', ')}`);
    }
    return unique;
  }

  /**
   * Save a fact. Saving the same fact twice returns the first one.
   * The facts in `replaces` become history.
   */
  remember(input: MemoryInput, replaces: string[] = []): { memory: Memory; duplicate: boolean } {
    const result = this.store.addMemory(
      this.createMemory(input),
      this.options.factLimit,
      this.checkReplaces(replaces)
    );
    if (!result.duplicate) this.indexInBackground();
    return result;
  }

  /**
   * Put a fact in the queue for the user to approve.
   * Returns the saved fact instead if the vault already has it.
   */
  propose(
    input: MemoryInput,
    replaces: string[] = []
  ): { saved: Memory } | { waiting: ProposedMemory } {
    const memory = this.createMemory(input);
    return this.store.addProposal({
      id: memory.id,
      memory,
      createdAt: memory.timestamp,
      replaces: this.checkReplaces(replaces),
    });
  }

  getProposals(): ProposedMemory[] {
    return this.store.listProposals();
  }

  /**
   * Older facts about the same name that this fact might make outdated.
   * This only supports a decision, so a failure gives an empty list instead of an error.
   */
  async similarFacts(memory: Memory): Promise<Memory[]> {
    return this.isIncognito() ? [] : this.findSimilar(memory, SIMILAR_FOR_AI);
  }

  private async findSimilar(memory: Memory, minScore: number): Promise<Memory[]> {
    const { entity, relationship } = memory;
    const others = (found: Memory[]) =>
      found.filter((other) => other.id !== memory.id).slice(0, SIMILAR_LIMIT);
    try {
      const vector = this.proposalVectors.get(memory.id) ?? (await this.factVector(memory));
      if (vector && this.embedder) {
        await this.waitForIndex(INDEX_WAIT_MS);
        const { model } = this.embedder;
        return others(
          this.store
            .searchVectors(vector, model, { entity }, SIMILAR_LIMIT + 1, minScore)
            .map(({ memory }) => memory)
        );
      }
    } catch (err) {
      console.error('⚠️  Could not compare with older facts by meaning:', (err as Error).message);
    }
    return others(this.store.findMemories({ entity, relationship }, SIMILAR_LIMIT + 1));
  }

  private async factVector(memory: Memory): Promise<Float32Array | null> {
    if (!this.embedder || (await this.embedder.prepare(MODEL_WAIT_MS))) return null;
    return this.embedder.embedFact(factText(memory));
  }

  /** Waiting facts, each with the older facts it might replace. The AI's choice comes first. */
  async getProposalsToReview(): Promise<Array<ProposedMemory & { similar: SimilarMemory[] }>> {
    const proposals = this.store.listProposals();
    const waiting = new Set(proposals.map((proposal) => proposal.id));
    for (const id of this.proposalVectors.keys()) {
      if (!waiting.has(id)) this.proposalVectors.delete(id);
    }
    const reviews = [];
    for (const proposal of proposals) {
      if (!this.proposalVectors.has(proposal.id)) {
        const vector = await this.factVector(proposal.memory).catch(() => null);
        if (vector) this.proposalVectors.set(proposal.id, vector);
      }
      const suggested = this.store.currentMemories(proposal.replaces);
      const found = await this.findSimilar(proposal.memory, SIMILAR_FOR_USER);
      const chosen = new Set(suggested.map((memory) => memory.id));
      const similar = uniqueById([...suggested, ...found]).map((memory) => ({
        ...memory,
        suggested: chosen.has(memory.id),
      }));
      reviews.push({ ...proposal, similar });
    }
    return reviews;
  }

  /**
   * Save a waiting fact in place of the facts in `replaces`, which become history.
   * Returns the saved fact, or null if the proposal is no longer pending.
   */
  approve(proposalId: string, replaces: string[] = []): Memory | null {
    const memory = this.store.approveProposal(proposalId, this.options.factLimit, replaces);
    if (memory) this.indexInBackground();
    return memory;
  }

  /** Returns false if the proposal is no longer pending. */
  reject(proposalId: string): boolean {
    return this.store.deleteProposal(proposalId);
  }

  /**
   * Correct a mistake in a fact. The old text is not kept as history. If the fact was right and has
   * changed, save a new one that replaces it instead. Returns null if there is no such current fact.
   */
  edit(id: string, text: FactText): Memory | null {
    const result = this.store.editMemory(id, {
      entity: requireText(text.entity, 'entity'),
      relationship: requireText(text.relationship, 'relationship'),
      value: requireText(text.value, 'value'),
    });
    if (!result) return null;
    if ('same' in result) {
      throw new InvalidInputError(
        `This fact is already saved: "${factText(result.same)}". Delete one of the two instead.`
      );
    }
    this.indexInBackground();
    return result.edited;
  }

  /** Returns how many of the given facts existed. */
  forget(ids: string[]): number {
    const deleted = this.store.deleteMemories(ids);
    this.dropEmptyDeletions();
    return deleted;
  }

  // ── Work notes ───────────────────────────────────────────────────────────

  private createNote(input: WorkNoteInput): WorkNote {
    const id = randomUUID();
    const title = requireNoteText(input.title, 'title');
    const project = input.project?.trim() || title;
    const source = input.source?.trim() || 'unknown';
    const timestamp = new Date();
    const withDetail = (text: string, detail: string | undefined, label: string) =>
      detail?.trim() ? `${text} (${label}${detail.trim()})` : text;

    const texts: Array<[NotePart, string]> = [
      ['result', requireNoteText(input.result, 'result')],
      ...requireItems(input.decisions, 'decisions').map((item): [NotePart, string] => [
        'decision',
        withDetail(requireNoteText(item?.what, 'decisions.what'), item.why, 'why: '),
      ]),
      ...requireItems(input.open, 'open').map((item): [NotePart, string] => [
        'open',
        requireNoteText(item, 'open'),
      ]),
      ...requireItems(input.files, 'files').map((item): [NotePart, string] => [
        'file',
        withDetail(requireNoteText(item?.path, 'files.path'), item.about, ''),
      ]),
    ];
    const parts = texts.map(([part, value]) => ({
      id: randomUUID(),
      entity: project,
      relationship: PART_LABELS[part],
      value: requireNoteText(value, PART_LABELS[part]),
      confidence: 0.8,
      source,
      timestamp,
      note: { id, title, part },
    }));
    return { id, title, project, source, timestamp, parts };
  }

  private isOpenItem(id: string): boolean {
    return this.store.currentMemories([id])[0]?.note?.part === 'open';
  }

  private checkDone(ids: string[] | undefined): string[] {
    const unique = [...new Set(requireItems(ids, 'done'))];
    const unknown = unique.filter((id) => !this.isOpenItem(id));
    if (unknown.length > 0) {
      throw new InvalidInputError(`There is no open item with the id ${unknown.join(', ')}`);
    }
    return unique;
  }

  /** Save a work note. Saving the same note twice returns the first one. */
  saveNote(input: WorkNoteInput): { note: WorkNote; duplicate: boolean } {
    const note = this.createNote(input);
    const saved = this.store.addNote(note, this.options.factLimit, this.checkDone(input.done));
    this.indexInBackground();
    return { note: saved, duplicate: saved.id !== note.id };
  }

  /**
   * Put a work note in the queue. Returns the saved note instead if the vault has it, unless it
   * should now close open items, because that needs approval too.
   */
  proposeNote(input: WorkNoteInput): { saved: WorkNote } | { waiting: ProposedNote } {
    const note = this.createNote(input);
    const done = this.checkDone(input.done);
    const saved = this.store.findSameNote(note);
    if (saved && done.length === 0) return { saved };
    return {
      waiting: this.store.addNoteProposal({ id: note.id, note, createdAt: note.timestamp, done }),
    };
  }

  /** Waiting work notes, each with the open items it would close. */
  getNotesToReview(): Array<Omit<ProposedNote, 'done'> & { done: Memory[] }> {
    return this.store
      .listNoteProposals()
      .map((proposal) => ({ ...proposal, done: this.store.currentMemories(proposal.done) }));
  }

  /** Save a waiting note and close the open items in `done`. Null if it is no longer pending. */
  approveNote(proposalId: string, done: string[] = []): WorkNote | null {
    // An item may have been closed or deleted since the note was written. That is fine.
    const open = done.filter((id) => this.isOpenItem(id));
    const note = this.store.approveNote(proposalId, this.options.factLimit, open);
    if (note) this.indexInBackground();
    return note;
  }

  getNotes(limit?: number): WorkNote[] {
    return this.store.listNotes(limit);
  }

  /** One note with all its parts, for an assistant. */
  readNote(id: string): { note: WorkNote | null; notice?: string } {
    if (this.isIncognito()) return { note: null, notice: INCOGNITO_NOTICE };
    return { note: this.store.getNote(requireText(id, 'id')) };
  }

  /** What is left to do in a project, newest first. */
  openItems(project: string): Memory[] {
    if (this.isIncognito()) return [];
    return this.store
      .findMemories({ entity: project, relationship: PART_LABELS.open })
      .filter((item) => item.note);
  }

  /** Mark an open item as done. Returns false if there is no such open item. */
  finishItem(id: string): boolean {
    return this.isOpenItem(id) && this.store.finishItems([id]) > 0;
  }

  // ── Documents ────────────────────────────────────────────────────────────

  private createDocument(
    input: Pick<DocumentInput, 'project' | 'about' | 'source'> & { title: string },
    kind: DocumentKind,
    location: string,
    content: string
  ): { document: StoredDocument; text: string } {
    const text = cleanText(content);
    if (!text) throw new InvalidInputError('This document has no text');
    if (text.length > MAX_DOCUMENT_LENGTH) {
      throw new InvalidInputError(
        `This document is too long (${text.length} characters, at most ${MAX_DOCUMENT_LENGTH}). Save its key points instead`
      );
    }
    const title = requireNoteText(input.title, 'title').replace(/\s+/g, ' ');
    const document = {
      id: randomUUID(),
      title,
      project: input.project?.trim() || title,
      about: input.about.trim(),
      kind,
      location: location.trim().slice(0, MAX_NOTE_TEXT),
      length: text.length,
      source: input.source?.trim() || 'unknown',
      timestamp: new Date(),
    };
    return { document, text };
  }

  /**
   * Save a document for an assistant. It waits for the user in these cases, whatever the settings:
   * - OmniMemory reads the file itself. An assistant that was misled could otherwise read any
   *   document on the computer this way, also those that nobody gave it.
   * - It would take the place of a saved document, because that one is then deleted.
   */
  async saveDocument(
    input: DocumentInput,
    requireApproval: boolean
  ): Promise<{ saved: StoredDocument; duplicate: boolean } | { waiting: ProposedDocument }> {
    const about = requireNoteText(input.about, 'about');
    const path = input.path?.trim();
    if (path && input.text) {
      throw new InvalidInputError('Pass "path" or "text", not both. The path is better');
    }
    const file = path ? await this.readForUser(() => readPath(path)) : null;
    const { document, text } = this.createDocument(
      { ...input, about, title: input.title?.trim() || (file ? titleFromPath(file.path) : '') },
      file ? 'original' : input.complete === true ? 'copy' : 'key points',
      file?.path ?? input.location ?? '',
      file?.text ?? requireText(input.text, 'path or text')
    );
    const same = this.store.findSameDocument(document, text);
    if (same) return { saved: same, duplicate: true };

    const replaces = this.store.findVersions(document).map(({ id }) => id);
    if (!requireApproval && !file && replaces.length === 0) {
      this.store.addDocument(document, text);
      this.indexInBackground();
      return { saved: document, duplicate: false };
    }
    const waiting = { id: document.id, document, text, createdAt: document.timestamp, replaces };
    this.store.addDocumentProposal(waiting);
    return { waiting };
  }

  /** Save a file that the user chose in the dashboard, if given in place of a saved document. */
  async addFile(
    bytes: Uint8Array,
    name: string,
    { project, replaces }: { project?: string; replaces?: string } = {}
  ): Promise<StoredDocument> {
    const old = replaces ? this.store.getDocument(replaces) : null;
    if (replaces && !old) throw new InvalidInputError('The document to replace is gone');
    const content = await this.readForUser(() => readBytes(bytes, name));
    const { document, text } = this.createDocument(
      {
        title: old?.title ?? titleFromPath(name),
        project: old?.project ?? project,
        about: old?.about ?? '',
        source: 'dashboard',
      },
      'original',
      // A browser only tells the name of the file. Keep a path or link that says more.
      old?.location.endsWith(name) ? old.location : name,
      content
    );
    const same = this.store.findSameDocument(document, text);
    if (same) throw new InvalidInputError(`This document is already saved: ${same.title}`);
    this.store.addDocument(document, text, old ? [old.id] : []);
    this.indexInBackground();
    return document;
  }

  private async readForUser<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (err) {
      if (err instanceof UnreadableFileError) throw new InvalidInputError(err.message);
      throw err;
    }
  }

  /** Waiting documents, each with the saved ones it could take the place of. */
  getDocumentsToReview(): Array<Omit<ProposedDocument, 'replaces'> & { older: StoredDocument[] }> {
    return this.store.listDocumentProposals().map(({ replaces, ...proposal }) => ({
      ...proposal,
      older: replaces.flatMap((id) => this.store.getDocument(id) ?? []),
    }));
  }

  /** Save a waiting document. With `replace`, the older versions are deleted. */
  approveDocument(proposalId: string, replace = false): StoredDocument | null {
    const document = this.store.approveDocument(proposalId, replace);
    if (document) this.indexInBackground();
    return document;
  }

  getDocuments(): StoredDocument[] {
    return this.store.listDocuments();
  }

  deleteDocument(id: string): boolean {
    const deleted = this.store.deleteDocument(id);
    this.dropEmptyDeletions();
    return deleted;
  }

  countDocumentsWith(term: string): number {
    return this.store.countDocumentsWith(term);
  }

  /** The whole text of a saved or waiting document, for the user. */
  getDocumentText(id: string): string | null {
    if (this.store.getDocument(id)) return this.store.readDocument(id).text;
    return this.store.listDocumentProposals().find((proposal) => proposal.id === id)?.text ?? null;
  }

  /** Part of a saved document, for an assistant. `next` is where to go on, or null at the end. */
  readDocument(
    id: string,
    from = 0
  ): { document: StoredDocument; text: string; next: number | null } | { notice: string } {
    if (this.isIncognito()) return { notice: INCOGNITO_NOTICE };
    const document = this.store.getDocument(requireText(id, 'id'));
    if (!document) return { notice: 'There is no document with this id' };
    const start = Number.isFinite(from) ? Math.floor(from) : 0;
    return { document, ...this.store.readDocument(document.id, start, READ_LENGTH) };
  }

  /** Documents of a project, for an assistant. */
  documentsOf(project: string): StoredDocument[] {
    return this.isIncognito() ? [] : this.store.listDocuments(project);
  }

  // ── Forgetting ───────────────────────────────────────────────────────────

  /** A fact, work note or document in a few words. Null if it is gone. */
  describe(id: string): SavedItem | null {
    const document = this.store.getDocument(id);
    if (document) return { id, kind: 'document', text: document.title };
    const note = this.store.getNote(id);
    if (note) return { id, kind: 'note', text: note.title };
    const [fact] = this.store.memoriesById([id]);
    return fact ? { id, kind: 'fact', text: factSentence(fact) } : null;
  }

  /** Ask the user to delete something. An assistant alone never can. */
  proposeDeletion(ids: string[], source = 'unknown'): ProposedDeletion {
    const unique = [...new Set(ids)];
    if (unique.length === 0) throw new InvalidInputError('ids is required');
    const unknown = unique.filter((id) => !this.describe(id));
    if (unknown.length > 0) {
      throw new InvalidInputError(`Nothing is saved with the id ${unknown.join(', ')}`);
    }
    return this.store.addDeletionProposal({
      id: randomUUID(),
      ids: unique,
      source,
      createdAt: new Date(),
    });
  }

  /** Waiting deletions, with what is still there of them. */
  getDeletionsToReview(): Array<Omit<ProposedDeletion, 'ids'> & { items: SavedItem[] }> {
    return this.store.listDeletionProposals().map(({ ids, ...proposal }) => ({
      ...proposal,
      items: ids.flatMap((id) => this.describe(id) ?? []),
    }));
  }

  /** Delete what a waiting deletion names. Returns null if it is no longer pending. */
  approveDeletion(proposalId: string): number | null {
    const proposal = this.store.listDeletionProposals().find(({ id }) => id === proposalId);
    if (!proposal || !this.store.deleteProposal(proposalId)) return null;
    return proposal.ids.filter((id) => this.remove(id)).length;
  }

  /** There is nothing to ask about something that is gone already. */
  private dropEmptyDeletions(): void {
    for (const { id, items } of this.getDeletionsToReview()) {
      if (items.length === 0) this.store.deleteProposal(id);
    }
  }

  /** Delete one fact, work note or document. */
  private remove(id: string): boolean {
    const note = this.store.getNote(id);
    if (note) return this.store.deleteMemories(note.parts.map((part) => part.id)) > 0;
    return this.store.deleteDocument(id) || this.store.deleteMemories([id]) > 0;
  }

  /** Take back something that was just saved. What a fact replaced becomes current again. */
  undo(id: string): boolean {
    const undone = this.store.undoMemory(id) || this.remove(id);
    this.dropEmptyDeletions();
    return undone;
  }

  /** Correct the value of a waiting fact before it is saved. */
  editProposal(id: string, value: string): boolean {
    this.proposalVectors.delete(id);
    return this.store.editProposal(id, requireText(value, 'value'));
  }

  // ── Names ────────────────────────────────────────────────────────────────

  /** Pairs of names that probably mean the same, with an example fact for each. */
  suggestSameNames(): Array<NamePair & { nameExample: string; targetExample: string }> {
    const decided = new Set(
      this.store.nameLinks().map(({ name, target }) => `${nameKey(name)}\n${nameKey(target)}`)
    );
    const example = (name: string) => {
      const [fact] = this.store.factsNaming(this.store.keyOf(name));
      return fact ? factText(fact) : '';
    };
    return findSameNames(this.store.knownNames())
      .filter(
        ({ name, target }) =>
          !decided.has(`${nameKey(name)}\n${nameKey(target)}`) &&
          !decided.has(`${nameKey(target)}\n${nameKey(name)}`)
      )
      .slice(0, MAX_NAME_SUGGESTIONS)
      .map((pair) => ({
        ...pair,
        nameExample: example(pair.name),
        targetExample: example(pair.target),
      }));
  }

  /** Pairs of names that the user confirmed or rejected. */
  getNameLinks(): NameLink[] {
    return this.store.nameLinks();
  }

  decideNames(name: string, target: string, same: boolean): void {
    this.store.linkNames(requireText(name, 'name'), requireText(target, 'target'), same);
  }

  /** Returns false if nothing was decided about this pair. */
  undoNames(name: string, target: string): boolean {
    return this.store.unlinkNames(requireText(name, 'name'), requireText(target, 'target'));
  }

  // ── Backup ───────────────────────────────────────────────────────────────

  exportBackup(password: string): Buffer {
    return encryptBackup(this.store.exportData(), password);
  }

  /** Call this once the exported file is written, for the reminder in the dashboard. */
  markExported(): void {
    this.store.setMeta(LAST_EXPORT_KEY, new Date().toISOString());
  }

  getBackupStatus(): BackupStatus {
    const saved = this.store.getMeta(LAST_EXPORT_KEY);
    const lastExport = saved ? new Date(saved) : null;
    const recent = lastExport && Date.now() - lastExport.getTime() <= BACKUP_DUE_MS;
    const isEmpty = this.store.countMemories() === 0 && this.store.countPassages() === 0;
    return { lastExport, due: !recent && !isEmpty };
  }

  /** Add what is missing here. Nothing is changed or deleted. */
  importBackup(
    file: Buffer,
    password: string
  ): { facts: number; notes: number; documents: number } {
    const added = this.store.importData(decryptBackup(file, password));
    this.indexInBackground();
    return added;
  }

  /** Files with older states of the memories. Deleting a fact does not change them. */
  getOldCopies(): OldCopy[] {
    return findOldCopies(this.store.path, this.options.legacyDbPath);
  }

  /** Returns false if the path is not one of the old copies. */
  deleteOldCopy(path: string): boolean {
    return deleteOldCopy(requireText(path, 'path'), this.store.path, this.options.legacyDbPath);
  }

  // ── History ──────────────────────────────────────────────────────────────

  /** Outdated facts, the latest change first. */
  getHistory(): Memory[] {
    return this.store.endedMemories();
  }

  /** Make an outdated fact current again. Returns null if there is no such fact. */
  restore(id: string): Memory | null {
    const memory = this.store.restoreMemory(id, this.options.factLimit);
    if (memory) this.indexInBackground();
    return memory;
  }

  // ── Indexing ─────────────────────────────────────────────────────────────

  /** Give every fact a vector from the current model. Only one run at a time. */
  indexPending(): Promise<void> {
    if (!this.embedder) return Promise.resolve();
    this.indexing ??= this.runIndexing(this.embedder).finally(() => {
      this.indexing = null;
    });
    return this.indexing;
  }

  private async runIndexing(embedder: Embedder): Promise<void> {
    while (!this.closed) {
      const batch = this.store.unindexedMemories(embedder.model, INDEX_BATCH);
      if (batch.length === 0) return;
      for (const memory of batch) {
        const vector = await embedder.embedFact(factText(memory));
        if (this.closed) return;
        this.store.saveVector(memory.id, embedder.model, vector, memory);
      }
    }
  }

  /**
   * The same for documents. It runs beside the facts, because a long document takes minutes, and a
   * question should not have to wait for that.
   */
  indexDocuments(): Promise<void> {
    if (!this.embedder) return Promise.resolve();
    this.indexingDocuments ??= this.runDocumentIndexing(this.embedder).finally(() => {
      this.indexingDocuments = null;
    });
    return this.indexingDocuments;
  }

  private async runDocumentIndexing(embedder: Embedder): Promise<void> {
    while (!this.closed) {
      const batch = this.store.unindexedPassages(embedder.model, INDEX_BATCH);
      if (batch.length === 0) return;
      for (const { id, title, place, text } of batch) {
        const vector = await embedder.embedPassage(place ? `${title}, ${place}` : title, text);
        if (this.closed) return;
        this.store.savePassageVector(id, embedder.model, vector);
      }
    }
  }

  /** Everything is already saved, so a failure here only delays search by meaning. */
  indexInBackground(): void {
    const report = (err: Error) => console.error('⚠️  Indexing paused:', err.message);
    this.indexPending().catch(report);
    this.indexDocuments().catch(report);
  }

  // ── Recall ───────────────────────────────────────────────────────────────

  async query(query: MemoryQuery): Promise<RecallResult> {
    if (this.isIncognito()) {
      return { memories: [], connected: [], passages: [], notice: INCOGNITO_NOTICE };
    }

    const wanted = Math.floor(Number(query.limit ?? DEFAULT_LIMIT));
    const limit = Number.isFinite(wanted)
      ? Math.min(MAX_LIMIT, Math.max(1, wanted))
      : DEFAULT_LIMIT;
    const filter: MemoryFilter = { entity: query.entity, relationship: query.relationship };
    const text = query.semantic?.trim();
    if (!text) {
      return { memories: this.store.findMemories(filter, limit), connected: [], passages: [] };
    }

    const codes = this.store.searchCodes(text, filter, MAX_CODE_MATCHES);
    const { found, vector, weak, ...result } = await this.search(text, filter, limit);
    const memories = uniqueById([...codes, ...found]).slice(0, limit);
    // A relationship says that the question is about facts.
    const inDocuments = query.relationship
      ? { passages: [] }
      : this.searchDocuments(text, query.entity, vector);
    const { passages } = inDocuments;
    const notices = [result.notice, inDocuments.notice].filter(Boolean).join(' ');
    // A fact with the exact code fits, however far away it is in meaning.
    if (weak && codes.length === 0) {
      const fit = passages.length > 0 ? ONLY_DOCUMENTS_NOTICE : NOTHING_FITS_NOTICE;
      const notice = memories.length > 0 && passages.length === 0 ? WEAK_NOTICE : fit;
      return {
        memories,
        connected: [],
        passages,
        notice: [notice, inDocuments.notice].filter(Boolean).join(' '),
      };
    }
    const connected = connectedFacts(
      this.store,
      memories,
      CONNECTED_LIMIT,
      vector && this.embedder ? { vector, model: this.embedder.model } : undefined
    );
    return { memories, connected, passages, ...(notices ? { notice: notices } : {}) };
  }

  /** Parts of documents that fit a question. Nothing is returned that is only loosely related. */
  private searchDocuments(
    text: string,
    project: string | undefined,
    vector: Float32Array | undefined
  ): { passages: FoundPassage[]; notice?: string } {
    const total = this.store.countPassages();
    if (total === 0) return { passages: [] };
    const codes = this.store.searchPassageCodes(text, PASSAGE_LIMIT, project);
    const best = (found: FoundPassage[]) => {
      const seen = new Set<string>();
      const all = [...codes, ...found].filter(({ document, position }) => {
        const key = `${document.id} ${position}`;
        return !seen.has(key) && seen.add(key);
      });
      // What a document is about comes with each of its passages, so it is only needed alone.
      const withText = new Set(
        all.filter(({ position }) => position >= 0).map(({ document }) => document.id)
      );
      return all
        .filter(({ document, position }) => position >= 0 || !withText.has(document.id))
        .slice(0, PASSAGE_LIMIT);
    };
    if (!vector || !this.embedder) {
      return { passages: best(this.store.searchPassageKeywords(text, PASSAGE_LIMIT, project)) };
    }
    const { model } = this.embedder;
    const found = this.store.searchPassages(
      vector,
      model,
      PASSAGE_LIMIT,
      MIN_PASSAGE_CLOSENESS,
      project
    );
    const indexed = this.store.countPassages(model);
    if (indexed >= total) return { passages: best(found) };
    const waiting = this.store.searchPassageKeywords(text, 1, project, model);
    return {
      passages: best([...found.slice(0, PASSAGE_LIMIT - waiting.length), ...waiting]),
      notice: `Documents are still being indexed (${indexed} of ${total} parts done), so parts of them may be missing.`,
    };
  }

  /** Search by meaning, or by keyword when that is not possible. */
  private async search(
    text: string,
    filter: MemoryFilter,
    limit: number
  ): Promise<{ found: Memory[]; vector?: Float32Array; weak?: boolean; notice?: string }> {
    const byKeyword = (reason?: string) => ({
      found: this.store.searchKeywords(text, filter, limit),
      notice: reason && `${reason} These results were found by keyword only.`,
    });
    const embedder = this.embedder;
    if (!embedder) return byKeyword();

    const problem = await embedder.prepare(MODEL_WAIT_MS);
    if (problem) return byKeyword(problem);

    try {
      await this.waitForIndex(INDEX_WAIT_MS);
      const vector = await embedder.embedQuery(text);
      // With a filter, the caller already chose what the facts are about, so none are left out.
      const minScore = filter.entity || filter.relationship ? undefined : MIN_CLOSENESS;
      const scored = this.store.searchVectors(vector, embedder.model, filter, limit, minScore);
      const found = scored.map(({ memory }) => memory);
      const weak = !scored.some(({ score }) => score >= CLEAR_CLOSENESS);
      const total = this.store.countMemories();
      const indexed = this.store.countIndexed(embedder.model);
      if (indexed >= total) return { found, vector, weak };

      // Facts without a vector can still be found by keyword. Give them a share of the results.
      const keyword = this.store.searchKeywords(text, filter, limit);
      const half = Math.ceil(limit / 2);
      return {
        found: uniqueById([...found.slice(0, half), ...keyword.slice(0, half), ...found]),
        vector,
        notice: `Indexing is still running (${indexed} of ${total} facts done), so results may be incomplete.`,
      };
    } catch (err) {
      return byKeyword(`Search by meaning failed (${(err as Error).message}).`);
    }
  }

  private async waitForIndex(waitMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    });
    try {
      await Promise.race([this.indexPending(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Follow links in the graph, starting from a name. */
  related(name: string, depth: number): RelatedResult & { notice?: string } {
    if (this.isIncognito()) return { facts: [], suggestions: [], notice: INCOGNITO_NOTICE };
    const steps = Number.isFinite(depth) ? Math.min(3, Math.max(1, Math.floor(depth))) : 1;
    return relatedFacts(this.store, requireText(name, 'name'), steps);
  }

  /** The most certain, most recent facts as text for a model. */
  getContextForModel(modelId: string): string {
    if (this.isIncognito()) return INCOGNITO_NOTICE;
    const work = [this.recentWork(), this.recentDocuments()].filter(Boolean).join('\n\n');
    const all = this.store
      .findMemories()
      .filter((memory) => !memory.note)
      .sort((a, b) => b.confidence - a.confidence || b.timestamp.getTime() - a.timestamp.getTime());
    if (all.length === 0) return work;

    const top = all.slice(0, CONTEXT_LIMIT);
    const adapter = getAdapter(modelId);
    const text = adapter
      ? adapter.translate(top)
      : top.map((m) => `${m.entity} ${m.relationship} ${m.value}`).join('\n');
    const more =
      all.length > top.length
        ? `(${top.length} of ${all.length} facts. Use omnimemory_query to find the others.)`
        : '';
    return [text, more, work].filter(Boolean).join('\n\n');
  }

  private recentWork(): string {
    const notes = this.store.listNotes(RECENT_NOTES);
    if (notes.length === 0) return '';
    const lines = notes.map((note) => {
      const open = note.parts.filter((part) => part.note?.part === 'open' && !part.endedAt).length;
      const date = note.timestamp.toISOString().slice(0, 10);
      return `- ${date} ${note.title} (project: ${note.project}, open items: ${open}, id: ${note.id})`;
    });
    return ['Recent work, details with omnimemory_read_note:', ...lines].join('\n');
  }

  private recentDocuments(): string {
    const documents = this.store.listDocuments().slice(0, RECENT_DOCUMENTS);
    if (documents.length === 0) return '';
    const lines = documents.map(
      ({ id, title, project, kind, timestamp }) =>
        `- ${timestamp.toISOString().slice(0, 10)} ${title} (project: ${project}, ${kind}, id: ${id})`
    );
    return ['Recent documents, text with omnimemory_read_document:', ...lines].join('\n');
  }

  // ── Activity ─────────────────────────────────────────────────────────────

  /** Remember which assistant read what. A failure must not keep the answer from it. */
  recordRead(source: string, ids: string[]): void {
    const unique = [...new Set(ids)];
    if (unique.length === 0 || this.isIncognito()) return;
    try {
      this.store.addRead(source, unique);
    } catch (err) {
      console.error('⚠️  Could not note what was read:', (err as Error).message);
    }
  }

  /** What was saved and read lately, newest first. */
  getActivity(limit = 100): Activity[] {
    const saved = [
      ...this.store.findMemories({}, limit).filter((memory) => !memory.note),
      ...this.store.listNotes(limit),
      ...this.store.listDocuments().slice(0, limit),
    ].map(({ id, source, timestamp }) => ({ time: timestamp, source, ids: [id], saved: true }));
    const read = this.store.listReads(limit).map((entry) => ({ ...entry, saved: false }));
    return [...saved, ...read]
      .sort((a, b) => b.time.getTime() - a.time.getTime())
      .slice(0, limit)
      .map(({ time, source, ids, saved }) => ({
        time,
        source,
        action: saved ? ('saved' as const) : ('read' as const),
        items: ids.flatMap((id) => this.describe(id) ?? []),
      }));
  }

  /** Names that the user linked have the same key. For grouping in the dashboard. */
  keyOf(name: string): string {
    return this.store.keyOf(name);
  }

  getMemories(filter: MemoryFilter = {}): Memory[] {
    return this.store.findMemories(filter);
  }

  getStats(): VaultStats {
    return this.store.stats(this.embedder?.model ?? '');
  }

  // ── Approval: applies to every process using this vault ──────────────────

  getApprovalMode(): ApprovalMode {
    const saved = this.store.getMeta(APPROVAL_KEY);
    return saved === 'ask' || saved === 'show' ? saved : (this.options.approvalMode ?? 'ask');
  }

  /** Whether the user has chosen a mode, or only the default applies. */
  hasApprovalMode(): boolean {
    return this.store.getMeta(APPROVAL_KEY) !== null;
  }

  setApprovalMode(mode: ApprovalMode): void {
    if (mode !== 'ask' && mode !== 'show') throw new InvalidInputError('mode must be ask or show');
    this.store.setMeta(APPROVAL_KEY, mode);
  }

  // ── Incognito: applies to every process using this vault ─────────────────

  isIncognito(): boolean {
    return this.store.getMeta(INCOGNITO_KEY) === 'on';
  }

  setIncognito(enabled: boolean): void {
    this.store.setMeta(INCOGNITO_KEY, enabled ? 'on' : 'off');
  }

  async close(): Promise<void> {
    this.closed = true;
    // First, because this also ends an indexing run that waits for a download.
    await this.embedder?.close();
    await this.indexing?.catch(() => undefined);
    await this.indexingDocuments?.catch(() => undefined);
    this.store.close();
  }
}
