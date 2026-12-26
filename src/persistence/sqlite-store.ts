/**
 * SQLite storage: the only copy of the data.
 *
 * Several OmniMemory processes can use the same file at once (Claude starts one for chat and
 * one for Code). Every change is a single-row write and every read goes to the file, so no
 * process can hold an outdated copy or overwrite what another one saved.
 *
 * SQLite does not erase what is deleted. The text stays readable in the files until it happens to
 * be overwritten, so every deletion is followed by wipe().
 */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type {
  DocumentKind,
  FactText,
  FoundPassage,
  Memory,
  MemoryFilter,
  NameLink,
  NotePart,
  ProposedDeletion,
  ProposedDocument,
  ProposedMemory,
  ProposedNote,
  StoredDocument,
  VaultStats,
  WorkNote,
} from '../core/types.js';
import type { KnownName, NamePair } from '../core/names.js';
import { toPassages } from '../documents/passages.js';
import { copyDatabase } from './copy-database.js';
import {
  anyWordExpression,
  codeExpression,
  factText,
  nameKey,
  toSearchText,
} from '../search/text.js';

/** How long a write waits while another process is writing. */
const BUSY_TIMEOUT_MS = 5000;
/** Wiping can be repeated, so it does not hold up the caller for long. */
const WIPE_TIMEOUT_MS = 200;
const WIPE_RETRY_MS = 1000;
const MAX_WIPE_RETRY_MS = 60_000;

/** How many times "an assistant read something" is kept. */
const KEPT_READS = 200;

/**
 * Whether the files may still have deleted text: WIPED, or a random value set by the last
 * deletion. Missing in databases from before this was tracked, which need a clean-up once.
 * This is not a schema version, so that copies started before an update keep working.
 */
const REMAINS_KEY = 'deleted_remains';
const WIPED = 'none';

/** Current schema version. Bump this when adding migrations. */
export const SCHEMA_VERSION = 8;

type Migration = (db: Database.Database) => void;

/**
 * Migrations keyed by the version they produce.
 * E.g. migration[2] upgrades from v1 → v2.
 */
const migrations: Record<number, Migration> = {
  2: (db) => {
    db.exec(`ALTER TABLE memories ADD COLUMN embedding BLOB`);
  },
  3: (db) => {
    // Tiers, trust scores and vectors of the old search modes are gone.
    db.exec(`
      ALTER TABLE memories DROP COLUMN tier;
      ALTER TABLE memories DROP COLUMN last_accessed;
      ALTER TABLE proposals DROP COLUMN trust_score;
      ALTER TABLE proposals DROP COLUMN requires_approval;
      ALTER TABLE memories ADD COLUMN embedding_model TEXT;
      ALTER TABLE memories ADD COLUMN entity_key TEXT NOT NULL DEFAULT '';
      ALTER TABLE memories ADD COLUMN relationship_key TEXT NOT NULL DEFAULT '';
      ALTER TABLE memories ADD COLUMN value_key TEXT NOT NULL DEFAULT '';
      UPDATE memories SET embedding = NULL;
      CREATE INDEX idx_memories_entity_key ON memories(entity_key);
      CREATE INDEX idx_memories_value_key ON memories(value_key);
      CREATE VIRTUAL TABLE memories_fts USING fts5(
        id UNINDEXED, text, tokenize = 'porter unicode61 remove_diacritics 2'
      );
    `);
    const rows = db.prepare(`SELECT id, entity, relationship, value FROM memories`).all() as Array<
      Pick<Memory, 'id' | 'entity' | 'relationship' | 'value'>
    >;
    const setKeys = db.prepare(
      `UPDATE memories SET entity_key = ?, relationship_key = ?, value_key = ? WHERE id = ?`
    );
    const addText = db.prepare(`INSERT INTO memories_fts (id, text) VALUES (?, ?)`);
    for (const row of rows) {
      setKeys.run(nameKey(row.entity), nameKey(row.relationship), nameKey(row.value), row.id);
      addText.run(row.id, toSearchText(factText(row)));
    }
  },
  4: (db) => {
    // Outdated facts stay in the table as history.
    db.exec(`
      ALTER TABLE memories ADD COLUMN ended_at TEXT;
      ALTER TABLE memories ADD COLUMN replaced_by TEXT;
      ALTER TABLE proposals ADD COLUMN replaces_json TEXT NOT NULL DEFAULT '[]';
    `);
  },
  5: (db) => {
    // Work notes. Their parts are facts with a note_id.
    db.exec(`
      CREATE TABLE notes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        project TEXT NOT NULL,
        source TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
      ALTER TABLE memories ADD COLUMN note_id TEXT;
      ALTER TABLE memories ADD COLUMN note_part TEXT;
      ALTER TABLE proposals ADD COLUMN kind TEXT NOT NULL DEFAULT 'fact';
      CREATE INDEX idx_memories_note ON memories(note_id);
    `);
  },
  6: (db) => {
    // What the user said about two names: same = 1 means one thing, 0 means two.
    db.exec(`
      CREATE TABLE name_links (
        key TEXT NOT NULL,
        target_key TEXT NOT NULL,
        name TEXT NOT NULL,
        target TEXT NOT NULL,
        same INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (key, target_key)
      );
    `);
  },
  7: (db) => {
    // Documents. The text is only in the passages, so that there is one place to delete it from.
    // Position -1 is what the document is about.
    db.exec(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        project TEXT NOT NULL,
        about TEXT NOT NULL,
        kind TEXT NOT NULL,
        location TEXT NOT NULL,
        length INTEGER NOT NULL,
        source TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
      CREATE TABLE passages (
        id INTEGER PRIMARY KEY,
        document_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        place TEXT NOT NULL,
        text TEXT NOT NULL,
        embedding_model TEXT,
        embedding BLOB,
        UNIQUE (document_id, position)
      );
      CREATE VIRTUAL TABLE passages_fts USING fts5(
        text, tokenize = 'porter unicode61 remove_diacritics 2'
      );
      INSERT INTO passages_fts (passages_fts, rank) VALUES ('secure-delete', 1);
    `);
  },
  8: (db) => {
    // Which assistant read what. Only ids, so that deleted text does not stay here.
    db.exec(`
      CREATE TABLE reads (
        id INTEGER PRIMARY KEY,
        time TEXT NOT NULL,
        source TEXT NOT NULL,
        ids_json TEXT NOT NULL
      );
    `);
  },
};

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function errorCode(err: unknown): string {
  return String((err as { code?: unknown } | null)?.code ?? '');
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Switching a new file to WAL ignores the busy timeout, so two first starts need a retry. */
function retryWhileBusy<T>(action: () => T): T {
  const deadline = Date.now() + BUSY_TIMEOUT_MS;
  for (;;) {
    try {
      return action();
    } catch (err) {
      if (!errorCode(err).startsWith('SQLITE_BUSY') || Date.now() > deadline) throw err;
      sleepSync(20);
    }
  }
}

function connect(path: string): Database.Database {
  const db = new Database(path, { timeout: BUSY_TIMEOUT_MS });
  try {
    retryWhileBusy(() => db.pragma('journal_mode = WAL'));
    db.pragma('secure_delete = ON');
    const result = db.pragma('quick_check(1)', { simple: true });
    if (result !== 'ok') {
      throw Object.assign(new Error(`Database check failed: ${result}`), {
        code: 'SQLITE_CORRUPT',
      });
    }
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

function getSchemaVersion(db: Database.Database): number {
  const hasTable = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`);
  if (!hasTable.get('memories')) return 0;
  if (hasTable.get('meta')) {
    const row = db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get() as
      | { value: string }
      | undefined;
    if (row) return parseInt(row.value, 10);
  }
  // Databases that predate version tracking.
  const columns = db.pragma('table_info(memories)') as Array<{ name: string }>;
  return columns.some((column) => column.name === 'embedding') ? 2 : 1;
}

function upgradeSchema(db: Database.Database, path: string): void {
  const found = getSchemaVersion(db);
  if (found > SCHEMA_VERSION) {
    throw new Error(
      `${path} was written by a newer version of OmniMemory (schema ${found}, this version reads ${SCHEMA_VERSION}). Please update OmniMemory.`
    );
  }
  if (found === SCHEMA_VERSION) return;

  const backupPath = `${path}.backup-v${found}`;
  if (found > 0 && !db.memory && copyDatabase(db, backupPath)) {
    console.error(`💾 Database upgrade: kept a backup at ${backupPath}`);
  }

  const upgrade = db.transaction(() => {
    // Another process may have upgraded the file while this one waited for the lock.
    let current = getSchemaVersion(db);
    if (current === 0) {
      db.exec(`
        CREATE TABLE memories (
          id TEXT PRIMARY KEY,
          entity TEXT NOT NULL,
          relationship TEXT NOT NULL,
          value TEXT NOT NULL,
          confidence REAL NOT NULL,
          source TEXT NOT NULL,
          timestamp TEXT NOT NULL,
          tier TEXT NOT NULL,
          last_accessed TEXT
        );
        CREATE INDEX idx_memories_timestamp ON memories(timestamp);
        CREATE TABLE proposals (
          id TEXT PRIMARY KEY,
          memory_json TEXT NOT NULL,
          source TEXT NOT NULL,
          trust_score REAL NOT NULL,
          requires_approval INTEGER NOT NULL,
          created_at TEXT
        );
      `);
      current = 1;
    }
    db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    while (current < SCHEMA_VERSION) {
      current += 1;
      migrations[current](db);
    }
    db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`).run(
      String(SCHEMA_VERSION)
    );
    db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES ('vault_id', ?)`).run(randomUUID());
  });
  upgrade.immediate();
}

function openDatabase(path: string): Database.Database {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let db: Database.Database;
  try {
    db = connect(path);
  } catch (err) {
    const code = errorCode(err);
    if (!code.startsWith('SQLITE_CORRUPT') && code !== 'SQLITE_NOTADB') throw err;
    const backupPath = `${path}.corrupt.${Date.now()}`;
    console.error(
      `⚠️  SQLite database is corrupted. Moving it to ${backupPath} and starting fresh.`
    );
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(path + suffix)) renameSync(path + suffix, backupPath + suffix);
    }
    db = connect(path);
  }
  try {
    upgradeSchema(db, path);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

type Row = Record<string, unknown>;

function rowToMemory(row: Row): Memory {
  return {
    id: String(row.id),
    entity: String(row.entity),
    relationship: String(row.relationship),
    value: String(row.value),
    confidence: Number(row.confidence),
    source: String(row.source),
    timestamp: new Date(String(row.timestamp)),
    ...(row.ended_at ? { endedAt: new Date(String(row.ended_at)) } : {}),
    ...(row.replaced_by ? { replacedBy: String(row.replaced_by) } : {}),
    ...(row.note_id
      ? {
          note: {
            id: String(row.note_id),
            title: String(row.note_title),
            part: row.note_part as NotePart,
          },
        }
      : {}),
  };
}

type NoteRow = Omit<WorkNote, 'timestamp' | 'parts'> & { timestamp: string };

function rowToProposal(row: Row): ProposedMemory {
  const memory = rowToMemory(JSON.parse(String(row.memory_json)) as Row);
  return {
    id: String(row.id),
    memory,
    createdAt: row.created_at ? new Date(String(row.created_at)) : memory.timestamp,
    replaces: JSON.parse(String(row.replaces_json)) as string[],
  };
}

function rowToNoteProposal(row: Row): ProposedNote {
  const { timestamp, parts, ...note } = JSON.parse(String(row.memory_json)) as NoteRow & {
    parts: Array<Omit<Memory, 'timestamp'>>;
  };
  const saved = new Date(timestamp);
  return {
    id: String(row.id),
    note: { ...note, timestamp: saved, parts: parts.map((p) => ({ ...p, timestamp: saved })) },
    createdAt: new Date(String(row.created_at)),
    done: JSON.parse(String(row.replaces_json)) as string[],
  };
}

type DocumentRow = Omit<StoredDocument, 'timestamp'> & { timestamp: string };

function rowToDocument(row: DocumentRow): StoredDocument {
  const { id, title, project, about, kind, location, length, source } = row;
  const timestamp = new Date(row.timestamp);
  return { id, title, project, about, kind, location, length, source, timestamp };
}

function rowToDocumentProposal(row: Row): ProposedDocument {
  const { text, ...document } = JSON.parse(String(row.memory_json)) as DocumentRow & {
    text: string;
  };
  return {
    id: String(row.id),
    document: rowToDocument(document),
    text,
    createdAt: new Date(String(row.created_at)),
    replaces: JSON.parse(String(row.replaces_json)) as string[],
  };
}

function toVector(blob: unknown): Float32Array {
  const buffer = blob as Buffer;
  // Copy: a Float32Array view needs 4-byte alignment, which the driver does not promise.
  return new Float32Array(new Uint8Array(buffer).buffer);
}

/** A passage together with its document, for rowToPassage(). */
const PASSAGE_COLUMNS =
  'd.*, p.id AS passage_id, p.position AS position, p.place AS place, p.text AS text';

function rowToPassage(row: Row): FoundPassage {
  return {
    document: rowToDocument(row as unknown as DocumentRow),
    place: String(row.place),
    text: String(row.text),
    position: Number(row.position),
  };
}

const COLUMNS = [
  'id',
  'entity',
  'relationship',
  'value',
  'confidence',
  'source',
  'timestamp',
  'ended_at',
  'replaced_by',
  'note_id',
  'note_part',
]
  .map((name) => `m.${name}`)
  .concat('(SELECT title FROM notes n WHERE n.id = m.note_id) AS note_title')
  .join(', ');

export class SqliteStore {
  private readonly db: Database.Database;
  /** Identifies this database, so two processes can tell whether they share it. */
  readonly vaultId: string;
  private wipeTimer: NodeJS.Timeout | undefined;

  constructor(readonly path: string) {
    this.db = openDatabase(path);
    this.vaultId = this.getMeta('vault_id') ?? '';
    this.wipe();
  }

  close(): void {
    // A last try. If it fails, the next start does it.
    this.wipe();
    clearTimeout(this.wipeTimer);
    this.db.close();
  }

  // ── Deleting for real ────────────────────────────────────────────────────

  /** Earlier versions left deleted text in the files, and current facts twice after a link. */
  private cleanUpOnce(): void {
    if (this.getMeta(REMAINS_KEY) !== null) return;
    this.db
      .transaction(() => {
        // Another process may have done it while this one waited.
        if (this.getMeta(REMAINS_KEY) !== null) return;
        // The keyword index only marks words as deleted. These settings are kept in the file.
        this.db.exec(`
          INSERT INTO memories_fts (memories_fts, rank) VALUES ('secure-delete', 1);
          INSERT INTO memories_fts (memories_fts) VALUES ('rebuild');
        `);
        this.endAllDuplicates();
        this.setMeta(REMAINS_KEY, randomUUID());
      })
      .immediate();
  }

  /** Call this in the transaction that deletes something, and wipe() after it. */
  private markRemains(): void {
    // Only an update: without a value, the clean-up above is still to be done.
    this.db.prepare(`UPDATE meta SET value = ? WHERE key = ?`).run(randomUUID(), REMAINS_KEY);
  }

  /**
   * Remove deleted text from the files. Another process that is reading or writing can prevent
   * this for a moment, so it is tried again until it works, also after a restart.
   */
  private wipe(retryMs = WIPE_RETRY_MS): void {
    clearTimeout(this.wipeTimer);
    if (this.getMeta(REMAINS_KEY) === WIPED) return;
    try {
      this.db.pragma(`busy_timeout = ${WIPE_TIMEOUT_MS}`);
      this.cleanUpOnce();
      const remains = this.getMeta(REMAINS_KEY);
      // Writing the file again removes copies that "secure_delete" does not know about. SQLite
      // leaves them behind when it moves a row to another place. Before that, check that the
      // changes can leave the -wal file, or it would grow with every try.
      if (this.emptyWal()) {
        this.db.exec('VACUUM');
        if (this.emptyWal()) {
          // Unless something else was deleted in the meantime.
          this.db
            .prepare(`UPDATE meta SET value = ? WHERE key = ? AND value = ?`)
            .run(WIPED, REMAINS_KEY, remains);
          return;
        }
      }
    } catch (err) {
      if (!errorCode(err).startsWith('SQLITE_BUSY')) {
        console.error('⚠️  Could not remove what is left of deleted facts:', errorMessage(err));
      }
    } finally {
      this.db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
    }
    this.wipeTimer = setTimeout(() => this.wipe(Math.min(retryMs * 2, MAX_WIPE_RETRY_MS)), retryMs);
    this.wipeTimer.unref();
  }

  /** Move all changes from the -wal file into the database. False if another process is busy. */
  private emptyWal(): boolean {
    const [result] = this.db.pragma('wal_checkpoint(TRUNCATE)') as Array<{ busy: number }>;
    return result.busy === 0;
  }

  // ── Names ────────────────────────────────────────────────────────────────

  /**
   * The key of a name in the graph. Names that the user linked have the same key.
   * Links can form a chain, but never a circle, because linkNames() starts at the end of one.
   */
  keyOf(name: string): string {
    const next = this.db.prepare(`SELECT target_key FROM name_links WHERE key = ? AND same = 1`);
    let key = nameKey(name);
    for (;;) {
      const link = next.get(key) as { target_key: string } | undefined;
      if (!link) return key;
      key = link.target_key;
    }
  }

  /** Two facts are the same when all three parts match, regardless of case and spacing. */
  private factKeys(memory: Memory): [string, string, string] {
    return [this.keyOf(memory.entity), nameKey(memory.relationship), this.keyOf(memory.value)];
  }

  /** The WHERE part for current facts matching a filter. Both are compared in normalized form. */
  private filterSql(filter: MemoryFilter): { sql: string; params: string[] } {
    const parts = ['AND m.ended_at IS NULL'];
    const params: string[] = [];
    if (filter.entity) {
      parts.push('AND m.entity_key = ?');
      params.push(this.keyOf(filter.entity));
    }
    if (filter.relationship) {
      parts.push('AND m.relationship_key = ?');
      params.push(nameKey(filter.relationship));
    }
    return { sql: parts.join(' '), params };
  }

  /** All names in current facts. Values of note parts are texts, not names. */
  knownNames(): KnownName[] {
    return this.db
      .prepare(
        `SELECT key, MIN(name) AS name, COUNT(*) AS facts, MAX(is_entity) AS isEntity FROM (
           SELECT entity_key AS key, entity AS name, 1 AS is_entity FROM memories
           WHERE ended_at IS NULL
           UNION ALL
           SELECT value_key, value, 0 FROM memories WHERE ended_at IS NULL AND note_id IS NULL
         ) GROUP BY key`
      )
      .all()
      .map((row) => ({ ...(row as KnownName), isEntity: (row as Row).isEntity === 1 }));
  }

  nameLinks(): NameLink[] {
    const rows = this.db
      .prepare(`SELECT name, target, same FROM name_links ORDER BY created_at DESC`)
      .all() as Array<NamePair & { same: number }>;
    return rows.map((row) => ({ ...row, same: row.same === 1 }));
  }

  /** Remember whether two names mean the same thing. If so, their facts are linked. */
  linkNames(name: string, target: string, same: boolean): void {
    this.db
      .transaction(() => {
        const key = this.keyOf(name);
        const targetKey = this.keyOf(target);
        if (key === targetKey) return;
        this.db
          .prepare(
            `INSERT OR REPLACE INTO name_links (key, target_key, name, target, same, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(key, targetKey, name, target, same ? 1 : 0, new Date().toISOString());
        if (same) {
          this.updateKeys(key);
          this.endDuplicates(targetKey);
        }
      })
      .immediate();
  }

  /**
   * Linked names can have the same fact. Keep the older one and move the other to history.
   * unlinkNames() brings it back.
   */
  private endDuplicates(key: string): void {
    const duplicates = this.db
      .prepare(
        `SELECT id, kept FROM (
           SELECT id, FIRST_VALUE(id) OVER (
             PARTITION BY entity_key, relationship_key, value_key ORDER BY timestamp, rowid
           ) AS kept
           FROM memories
           WHERE ended_at IS NULL AND note_id IS NULL AND (entity_key = ? OR value_key = ?)
         ) WHERE id <> kept`
      )
      .all(key, key) as Array<{ id: string; kept: string }>;
    for (const { id, kept } of duplicates) this.endMemories([id], kept);
  }

  private endAllDuplicates(): void {
    for (const link of this.nameLinks()) {
      if (link.same) this.endDuplicates(this.keyOf(link.target));
    }
  }

  /** Compute the keys again for all facts that have this one, after a link changed. */
  private updateKeys(key: string): void {
    const rows = this.db
      .prepare(`SELECT id, entity, value FROM memories WHERE entity_key = ? OR value_key = ?`)
      .all(key, key) as Array<Pick<Memory, 'id' | 'entity' | 'value'>>;
    const set = this.db.prepare(`UPDATE memories SET entity_key = ?, value_key = ? WHERE id = ?`);
    for (const row of rows) set.run(this.keyOf(row.entity), this.keyOf(row.value), row.id);
  }

  /** Forget what the user said about a pair of names. Returns false if there was nothing. */
  unlinkNames(name: string, target: string): boolean {
    const removed = this.db
      .transaction(() => {
        // All facts that this link can affect have this key. The target can be linked elsewhere.
        const key = this.keyOf(name);
        // Only a link can give a fact and the one that replaced it the same keys.
        const sameAsNewer = this.db.prepare(
          `SELECT old.id FROM memories old JOIN memories new ON new.id = old.replaced_by
           WHERE (old.entity_key = ? OR old.value_key = ?)
             AND old.entity_key = new.entity_key AND old.relationship_key = new.relationship_key
             AND old.value_key = new.value_key`
        );
        const idsWith = (current: string) =>
          (sameAsNewer.all(current, current) as Array<{ id: string }>).map((row) => row.id);
        const endedByLink = idsWith(key);
        const { changes } = this.db
          .prepare(`DELETE FROM name_links WHERE name = ? AND target = ?`)
          .run(name, target);
        if (changes === 0) return false;
        this.updateKeys(key);

        const keys = [key, this.keyOf(name)];
        const stillSame = new Set(keys.flatMap(idsWith));
        const restore = this.db.prepare(
          `UPDATE memories SET ended_at = NULL, replaced_by = NULL WHERE id = ?`
        );
        for (const id of endedByLink) if (!stillSame.has(id)) restore.run(id);
        // With several links, some of these can still be the same as each other.
        for (const each of keys) this.endDuplicates(each);
        this.markRemains();
        return true;
      })
      .immediate();
    this.wipe();
    return removed;
  }

  // ── Backup ───────────────────────────────────────────────────────────────

  /** The whole database as one file. */
  exportData(): Buffer {
    const partial = `${this.path}.export-${process.pid}`;
    rmSync(partial, { force: true });
    try {
      copyDatabase(this.db, partial);
      return readFileSync(partial);
    } finally {
      rmSync(partial, { force: true });
    }
  }

  /**
   * Add everything from an exported database that is missing here. Nothing is changed or deleted.
   * Returns how many facts, work notes and documents were added.
   */
  importData(data: Buffer): { facts: number; notes: number; documents: number } {
    const source = new Database(data);
    try {
      upgradeSchema(source, 'The backup');
      return this.db.transaction(() => this.copyMissing(source)).immediate();
    } finally {
      source.close();
    }
  }

  private copyMissing(source: Database.Database): {
    facts: number;
    notes: number;
    documents: number;
  } {
    const copy = (table: string, rows: Row[]): number => {
      let added = 0;
      for (const row of rows) {
        const columns = Object.keys(row);
        added += this.db
          .prepare(
            `INSERT OR IGNORE INTO ${table} (${columns.join(', ')})
             VALUES (${columns.map(() => '?').join(', ')})`
          )
          .run(...Object.values(row)).changes;
      }
      return added;
    };
    const all = (table: string) => source.prepare(`SELECT * FROM ${table}`).all() as Row[];

    for (const link of all('name_links') as unknown as Array<NamePair & { same: number }>) {
      const known = this.nameLinks().some((l) => l.name === link.name && l.target === link.target);
      if (!known) this.linkNames(link.name, link.target, link.same === 1);
    }
    const exists = this.db.prepare(`SELECT 1 FROM memories WHERE id = ?`);
    const missing = all('memories').filter((row) => {
      if (exists.get(row.id)) return false;
      return row.note_id || row.ended_at || !this.findSame(rowToMemory(row));
    });
    const facts = copy(
      'memories',
      missing.map((row) => {
        const [entity_key, relationship_key, value_key] = this.factKeys(rowToMemory(row));
        return { ...row, entity_key, relationship_key, value_key };
      })
    );
    const addText = this.db.prepare(`INSERT INTO memories_fts (id, text) VALUES (?, ?)`);
    for (const row of missing) addText.run(row.id, toSearchText(factText(rowToMemory(row))));
    this.endAllDuplicates();
    const notes = copy('notes', all('notes'));
    const documents = this.copyMissingDocuments(source);
    copy('proposals', all('proposals'));
    return { facts, notes, documents };
  }

  private copyMissingDocuments(source: Database.Database): number {
    const rows = source.prepare(`SELECT * FROM documents`).all() as DocumentRow[];
    const passages = source.prepare(
      `SELECT position, text, embedding, embedding_model FROM passages
       WHERE document_id = ? ORDER BY position`
    );
    let added = 0;
    for (const document of rows.map(rowToDocument)) {
      if (this.getDocument(document.id)) continue;
      const parts = passages.all(document.id) as Array<{ position: number; text: string } & Row>;
      const text = parts.filter(({ position }) => position >= 0).map((part) => part.text);
      if (this.findSameDocument(document, text.join(''))) continue;
      this.insertDocument(document, text.join(''));
      for (const { position, embedding, embedding_model } of parts) {
        this.db
          .prepare(
            `UPDATE passages SET embedding = ?, embedding_model = ?
             WHERE document_id = ? AND position = ?`
          )
          .run(embedding, embedding_model, document.id, position);
      }
      added += 1;
    }
    return added;
  }

  // ── Facts ────────────────────────────────────────────────────────────────

  /**
   * Save one fact. If the same fact is already stored, that one is returned instead.
   * Throws when the vault already holds `factLimit` facts (0 = unlimited).
   */
  addMemory(
    memory: Memory,
    factLimit = 0,
    replaces: string[] = []
  ): { memory: Memory; duplicate: boolean } {
    return this.db.transaction(() => this.insertMemory(memory, factLimit, replaces)).immediate();
  }

  private findSame(memory: Memory): Memory | undefined {
    const row = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM memories m
         WHERE m.entity_key = ? AND m.relationship_key = ? AND m.value_key = ?
           AND m.ended_at IS NULL AND m.note_id IS NULL LIMIT 1`
      )
      .get(...this.factKeys(memory)) as Row | undefined;
    return row && rowToMemory(row);
  }

  private insertMemory(
    memory: Memory,
    factLimit: number,
    replaces: string[]
  ): { memory: Memory; duplicate: boolean } {
    const existing = this.findSame(memory);
    const newId = (existing ?? memory).id;
    this.endMemories(
      replaces.filter((id) => id !== newId),
      newId
    );
    if (existing) return { memory: existing, duplicate: true };

    this.checkLimit(factLimit);
    this.insertRow(memory);
    return { memory, duplicate: false };
  }

  private insertRow(memory: Memory): void {
    this.db
      .prepare(
        `INSERT INTO memories
         (id, entity, relationship, value, confidence, source, timestamp,
          entity_key, relationship_key, value_key, note_id, note_part)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        memory.id,
        memory.entity,
        memory.relationship,
        memory.value,
        memory.confidence,
        memory.source,
        memory.timestamp.toISOString(),
        ...this.factKeys(memory),
        memory.note?.id ?? null,
        memory.note?.part ?? null
      );
    this.db
      .prepare(`INSERT INTO memories_fts (id, text) VALUES (?, ?)`)
      .run(memory.id, toSearchText(factText(memory)));
  }

  private checkLimit(factLimit: number, adding = 1): void {
    if (factLimit > 0 && this.countMemories() + adding > factLimit) {
      throw new Error(
        `Fact limit reached (${factLimit}). Delete facts in the dashboard or raise FACT_LIMIT.`
      );
    }
  }

  /**
   * Correct the text of a current fact. The old text is not kept, because it was a mistake.
   * Nothing changes if another current fact already says the same. That one is returned as `same`.
   * Returns null if there is no such fact.
   */
  editMemory(id: string, text: FactText): { edited: Memory } | { same: Memory } | null {
    const result = this.db
      .transaction(() => {
        const [memory] = this.currentMemories([id]);
        if (!memory || memory.note) return null;
        const edited = { ...memory, ...text };
        const same = this.findSame(edited);
        if (same && same.id !== id) return { same };
        this.changeText(memory, text);
        this.markRemains();
        return { edited };
      })
      .immediate();
    this.wipe();
    return result;
  }

  private changeText(memory: Memory, text: FactText): void {
    const get = this.db.prepare(`SELECT ${COLUMNS} FROM memories m WHERE m.replaced_by = ?`);
    const keys = this.factKeys(memory).join('\n');
    const doubles = (get.all(memory.id) as Row[])
      .map(rowToMemory)
      .filter((old) => this.factKeys(old).join('\n') === keys);

    const edited = { ...memory, ...text };
    this.db
      .prepare(
        `UPDATE memories SET entity = ?, relationship = ?, value = ?, entity_key = ?,
           relationship_key = ?, value_key = ?, embedding = NULL, embedding_model = NULL
         WHERE id = ?`
      )
      .run(edited.entity, edited.relationship, edited.value, ...this.factKeys(edited), memory.id);
    this.db
      .prepare(`UPDATE memories_fts SET text = ? WHERE id = ?`)
      .run(toSearchText(factText(edited)), memory.id);

    // The same fact under a linked name has the same mistake. Only the name it uses is its own.
    for (const old of doubles) {
      const change = (part: keyof FactText) =>
        nameKey(memory[part]) === nameKey(text[part]) ? old[part] : text[part];
      this.changeText(old, {
        entity: change('entity'),
        relationship: change('relationship'),
        value: change('value'),
      });
    }
  }

  /** `replacedBy` is null for a finished task, which nothing takes the place of. */
  private endMemories(ids: string[], replacedBy: string | null): number {
    const end = this.db.prepare(
      `UPDATE memories SET ended_at = ?, replaced_by = ? WHERE id = ? AND ended_at IS NULL`
    );
    const now = new Date().toISOString();
    return ids.reduce((ended, id) => ended + end.run(now, replacedBy, id).changes, 0);
  }

  /**
   * Make an outdated fact current again. If the same fact was saved again in the meantime,
   * nothing changes and that one is returned. Returns null if there is no such fact.
   */
  restoreMemory(id: string, factLimit = 0): Memory | null {
    return this.db
      .transaction(() => {
        const row = this.db.prepare(`SELECT ${COLUMNS} FROM memories m WHERE m.id = ?`).get(id) as
          | Row
          | undefined;
        if (!row) return null;
        const memory = rowToMemory(row);
        const same = memory.note ? undefined : this.findSame(memory);
        if (same) return same;
        this.checkLimit(factLimit);
        this.db
          .prepare(`UPDATE memories SET ended_at = NULL, replaced_by = NULL WHERE id = ?`)
          .run(id);
        return rowToMemory({ ...row, ended_at: null, replaced_by: null });
      })
      .immediate();
  }

  /** Outdated facts, the latest change first. */
  endedMemories(): Memory[] {
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM memories m WHERE m.ended_at IS NOT NULL ORDER BY m.ended_at DESC`
      )
      .all() as Row[];
    return rows.map(rowToMemory);
  }

  /** The given facts, also outdated ones, without those that are unknown. */
  memoriesById(ids: string[]): Memory[] {
    const get = this.db.prepare(`SELECT ${COLUMNS} FROM memories m WHERE m.id = ?`);
    return ids.flatMap((id) => {
      const row = get.get(id) as Row | undefined;
      return row ? [rowToMemory(row)] : [];
    });
  }

  /** The given facts, without those that are unknown or outdated. */
  currentMemories(ids: string[]): Memory[] {
    const get = this.db.prepare(
      `SELECT ${COLUMNS} FROM memories m WHERE m.id = ? AND m.ended_at IS NULL`
    );
    return ids
      .map((id) => get.get(id) as Row | undefined)
      .filter((row): row is Row => row !== undefined)
      .map(rowToMemory);
  }

  /** Delete facts by id. Returns how many existed. */
  deleteMemories(ids: string[]): number {
    const fromMemories = this.db.prepare(`DELETE FROM memories WHERE id = ?`);
    const fromIndex = this.db.prepare(`DELETE FROM memories_fts WHERE id = ?`);
    const deleted = this.db
      .transaction(() => {
        let count = 0;
        for (const id of ids) {
          count += fromMemories.run(id).changes;
          fromIndex.run(id);
        }
        this.db.exec(
          `DELETE FROM notes WHERE id NOT IN (SELECT note_id FROM memories WHERE note_id IS NOT NULL)`
        );
        if (count > 0) this.markRemains();
        return count;
      })
      .immediate();
    this.wipe();
    return deleted;
  }

  private count(sql: string, ...params: string[]): number {
    return (this.db.prepare(`SELECT COUNT(*) AS count FROM ${sql}`).get(...params) as Row)
      .count as number;
  }

  /** Number of current facts. */
  countMemories(): number {
    return this.count(`memories WHERE ended_at IS NULL`);
  }

  /** Facts matching the filter, newest first. */
  findMemories(filter: MemoryFilter = {}, limit = -1): Memory[] {
    const { sql, params } = this.filterSql(filter);
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM memories m WHERE 1 = 1 ${sql} ORDER BY m.timestamp DESC, m.rowid DESC LIMIT ?`
      )
      .all(...params, limit) as Row[];
    return rows.map(rowToMemory);
  }

  // ── Keyword search ───────────────────────────────────────────────────────

  private matchText(expression: string | null, filter: MemoryFilter, limit: number): Memory[] {
    if (!expression) return [];
    const { sql, params } = this.filterSql(filter);
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM memories_fts JOIN memories m ON m.id = memories_fts.id
         WHERE memories_fts MATCH ? ${sql} ORDER BY bm25(memories_fts) LIMIT ?`
      )
      .all(expression, ...params, limit) as Row[];
    return rows.map(rowToMemory);
  }

  /** Facts sharing any meaningful word with the query, best match first. */
  searchKeywords(query: string, filter: MemoryFilter, limit: number): Memory[] {
    return this.matchText(anyWordExpression(query), filter, limit);
  }

  /** Facts containing a code from the query. Empty when the code is too common to mean anything. */
  searchCodes(query: string, filter: MemoryFilter, maxMatches: number): Memory[] {
    const matches = this.matchText(codeExpression(query), filter, maxMatches + 1);
    return matches.length > maxMatches ? [] : matches;
  }

  // ── Vector search ────────────────────────────────────────────────────────

  /** Facts without a vector from this model: new ones, or all of them after a model change. */
  unindexedMemories(model: string, limit: number): Memory[] {
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM memories m
         WHERE m.embedding_model IS NOT ? AND m.ended_at IS NULL LIMIT ?`
      )
      .all(model, limit) as Row[];
    return rows.map(rowToMemory);
  }

  countIndexed(model: string): number {
    return this.count(`memories WHERE embedding_model = ? AND ended_at IS NULL`, model);
  }

  /** With `text`, the vector is only saved if the fact was not edited in the meantime. */
  saveVector(id: string, model: string, vector: Float32Array, text?: FactText): void {
    const { entity = null, relationship = null, value = null } = text ?? {};
    this.db
      .prepare(
        `UPDATE memories SET embedding = ?, embedding_model = ? WHERE id = ?
           AND entity = IFNULL(?, entity) AND relationship = IFNULL(?, relationship)
           AND value = IFNULL(?, value)`
      )
      .run(
        Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength),
        model,
        id,
        entity,
        relationship,
        value
      );
  }

  /** Vectors by fact id, only those made by `model`. */
  vectorsFor(ids: string[], model: string): Map<string, Float32Array> {
    const get = this.db.prepare(
      `SELECT embedding FROM memories WHERE id = ? AND embedding_model = ?`
    );
    const vectors = new Map<string, Float32Array>();
    for (const id of ids) {
      const row = get.get(id, model) as { embedding: Buffer } | undefined;
      if (row) vectors.set(id, toVector(row.embedding));
    }
    return vectors;
  }

  /**
   * The facts closest in meaning to the query vector, best first, with their closeness (at most 1).
   * Vectors are unit length.
   */
  searchVectors(
    query: Float32Array,
    model: string,
    filter: MemoryFilter,
    limit: number,
    minScore = -1
  ): Array<{ memory: Memory; score: number }> {
    const { sql, params } = this.filterSql(filter);
    const scored: Array<{ id: string; score: number }> = [];
    const rows = this.db
      .prepare(`SELECT m.id, m.embedding FROM memories m WHERE m.embedding_model = ? ${sql}`)
      .iterate(model, ...params) as IterableIterator<{ id: string; embedding: Buffer }>;
    for (const row of rows) {
      const vector = toVector(row.embedding);
      let score = 0;
      for (let i = 0; i < query.length; i++) score += query[i] * vector[i];
      if (score >= minScore) scored.push({ id: row.id, score });
    }
    scored.sort((a, b) => b.score - a.score);
    const get = this.db.prepare(`SELECT ${COLUMNS} FROM memories m WHERE m.id = ?`);
    return scored.slice(0, limit).flatMap(({ id, score }) => {
      const row = get.get(id) as Row | undefined;
      return row ? [{ memory: rowToMemory(row), score }] : [];
    });
  }

  // ── Graph: each fact is an edge from its entity to its value ─────────────

  /** All facts that have this name as entity or value. */
  factsNaming(key: string): Memory[] {
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM memories m
         WHERE (m.entity_key = ? OR m.value_key = ?) AND m.ended_at IS NULL
         ORDER BY m.timestamp DESC`
      )
      .all(key, key) as Row[];
    return rows.map(rowToMemory);
  }

  /** Entity names containing the given text, for "did you mean" suggestions. */
  similarNames(key: string, limit: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT MIN(entity) AS name FROM memories
         WHERE instr(entity_key, ?) > 0 AND ended_at IS NULL GROUP BY entity_key ORDER BY COUNT(*) DESC LIMIT ?`
      )
      .all(key, limit) as Array<{ name: string }>;
    return rows.map((row) => row.name);
  }

  // ── Work notes ───────────────────────────────────────────────────────────

  private partsOf(noteId: string): Memory[] {
    const rows = this.db
      .prepare(`SELECT ${COLUMNS} FROM memories m WHERE m.note_id = ? ORDER BY m.rowid`)
      .all(noteId) as Row[];
    return rows.map(rowToMemory);
  }

  /** Work notes with all their parts, newest first. */
  listNotes(limit = -1): WorkNote[] {
    const rows = this.db
      .prepare(`SELECT * FROM notes ORDER BY timestamp DESC, rowid DESC LIMIT ?`)
      .all(limit) as NoteRow[];
    return rows.map((row) => this.toNote(row));
  }

  getNote(id: string): WorkNote | null {
    const row = this.db.prepare(`SELECT * FROM notes WHERE id = ?`).get(id) as NoteRow | undefined;
    return row ? this.toNote(row) : null;
  }

  private toNote(row: NoteRow): WorkNote {
    return { ...row, timestamp: new Date(row.timestamp), parts: this.partsOf(row.id) };
  }

  findSameNote(note: WorkNote): WorkNote | undefined {
    const content = ({ title, project, parts }: WorkNote) =>
      JSON.stringify([title, project, ...parts.map((part) => [part.note?.part, part.value])]);
    return this.listNotes().find((other) => content(other) === content(note));
  }

  /**
   * Save a note and close the open items it finished, all or nothing.
   * If the same note is already stored, that one is returned.
   */
  addNote(note: WorkNote, factLimit = 0, done: string[] = []): WorkNote {
    return this.db.transaction(() => this.insertNote(note, factLimit, done)).immediate();
  }

  private insertNote(note: WorkNote, factLimit: number, done: string[]): WorkNote {
    this.endMemories(done, null);
    const same = this.findSameNote(note);
    if (same) return same;
    this.checkLimit(factLimit, note.parts.length);
    this.db
      .prepare(`INSERT INTO notes (id, title, project, source, timestamp) VALUES (?, ?, ?, ?, ?)`)
      .run(note.id, note.title, note.project, note.source, note.timestamp.toISOString());
    for (const part of note.parts) this.insertRow(part);
    return note;
  }

  /** Mark open items as done. Returns how many were open. */
  finishItems(ids: string[]): number {
    return this.endMemories(ids, null);
  }

  // ── Documents ────────────────────────────────────────────────────────────

  private insertDocument(document: StoredDocument, text: string): void {
    const { id, title, project, about, kind, location, length, source, timestamp } = document;
    this.db
      .prepare(
        `INSERT INTO documents (id, title, project, about, kind, location, length, source, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, title, project, about, kind, location, length, source, timestamp.toISOString());
    const addPassage = this.db.prepare(
      `INSERT INTO passages (document_id, position, place, text) VALUES (?, ?, ?, ?)`
    );
    const addText = this.db.prepare(`INSERT INTO passages_fts (rowid, text) VALUES (?, ?)`);
    const add = (position: number, place: string, content: string) => {
      const { lastInsertRowid } = addPassage.run(id, position, place, content);
      addText.run(lastInsertRowid, toSearchText(`${title} ${content}`));
    };
    if (about) add(-1, '', about);
    toPassages(text).forEach((passage, index) => add(index, passage.place, passage.text));
  }

  private removeDocument(id: string): boolean {
    const passages = this.db
      .prepare(`SELECT id FROM passages WHERE document_id = ?`)
      .all(id) as Array<{ id: number }>;
    const fromIndex = this.db.prepare(`DELETE FROM passages_fts WHERE rowid = ?`);
    for (const passage of passages) fromIndex.run(passage.id);
    this.db.prepare(`DELETE FROM passages WHERE document_id = ?`).run(id);
    const { changes } = this.db.prepare(`DELETE FROM documents WHERE id = ?`).run(id);
    if (changes > 0) this.markRemains();
    return changes > 0;
  }

  /** Save a document in place of those in `replaces`, which are deleted. */
  addDocument(document: StoredDocument, text: string, replaces: string[] = []): void {
    this.db
      .transaction(() => {
        for (const id of replaces) this.removeDocument(id);
        this.insertDocument(document, text);
      })
      .immediate();
    if (replaces.length > 0) this.wipe();
  }

  deleteDocument(id: string): boolean {
    const deleted = this.db.transaction(() => this.removeDocument(id)).immediate();
    this.wipe();
    return deleted;
  }

  getDocument(id: string): StoredDocument | null {
    const row = this.db.prepare(`SELECT * FROM documents WHERE id = ?`).get(id) as
      | DocumentRow
      | undefined;
    return row ? rowToDocument(row) : null;
  }

  /** Newest first. With a project, only the documents that belong to it. */
  listDocuments(project?: string): StoredDocument[] {
    const rows = this.db
      .prepare(`SELECT * FROM documents ORDER BY timestamp DESC, rowid DESC`)
      .all() as DocumentRow[];
    const documents = rows.map(rowToDocument);
    if (!project) return documents;
    const key = this.keyOf(project);
    return documents.filter((document) => this.keyOf(document.project) === key);
  }

  /** Text from the given passage on, as whole passages of together at most `maxLength`. */
  readDocument(id: string, from = 0, maxLength = Infinity): { text: string; next: number | null } {
    const rows = this.db
      .prepare(
        `SELECT position, text FROM passages WHERE document_id = ? AND position >= ? ORDER BY position`
      )
      .iterate(id, Math.max(0, from)) as IterableIterator<{ position: number; text: string }>;
    let text = '';
    for (const row of rows) {
      if (text && text.length + row.text.length > maxLength) return { text, next: row.position };
      text += row.text;
    }
    return { text, next: null };
  }

  /** A saved document of the same project with exactly this text, and at least as reliable. */
  findSameDocument(document: StoredDocument, text: string): StoredDocument | undefined {
    const kinds: DocumentKind[] = ['key points', 'copy', 'original'];
    return this.listDocuments(document.project).find(
      (other) =>
        kinds.indexOf(other.kind) >= kinds.indexOf(document.kind) &&
        other.length === document.length &&
        this.readDocument(other.id).text === text
    );
  }

  /** Saved documents that this one is probably a newer or more complete version of. */
  findVersions(document: StoredDocument): StoredDocument[] {
    return this.listDocuments(document.project).filter(
      (other) =>
        other.id !== document.id &&
        (nameKey(other.title) === nameKey(document.title) ||
          (document.location !== '' && other.location === document.location))
    );
  }

  /** Queue a document. One that waits already with the same project and title is updated. */
  addDocumentProposal(proposal: ProposedDocument): void {
    this.db
      .transaction(() => {
        const key = ({ document }: ProposedDocument) =>
          `${this.keyOf(document.project)}\n${nameKey(document.title)}`;
        for (const waiting of this.listDocumentProposals()) {
          if (key(waiting) === key(proposal)) this.removeProposal(waiting.id);
        }
        const { document, text } = proposal;
        this.db
          .prepare(
            `INSERT INTO proposals (id, memory_json, source, created_at, replaces_json, kind)
             VALUES (?, ?, ?, ?, ?, 'document')`
          )
          .run(
            proposal.id,
            JSON.stringify({ ...document, text }),
            document.source,
            proposal.createdAt.toISOString(),
            JSON.stringify(proposal.replaces)
          );
      })
      .immediate();
    this.wipe();
  }

  listDocumentProposals(): ProposedDocument[] {
    const rows = this.db
      .prepare(`SELECT * FROM proposals WHERE kind = 'document' ORDER BY created_at`)
      .all() as Row[];
    return rows.map(rowToDocumentProposal);
  }

  /** Save a waiting document, if wanted in place of the older versions. Null if not pending. */
  approveDocument(id: string, replace: boolean): StoredDocument | null {
    const document = this.db
      .transaction(() => {
        const proposal = this.listDocumentProposals().find((other) => other.id === id);
        if (!proposal) return null;
        if (replace) for (const old of proposal.replaces) this.removeDocument(old);
        this.insertDocument(proposal.document, proposal.text);
        this.removeProposal(id);
        return proposal.document;
      })
      .immediate();
    this.wipe();
    return document;
  }

  // ── Who read what ────────────────────────────────────────────────────────

  addRead(source: string, ids: string[]): void {
    this.db
      .transaction(() => {
        const { lastInsertRowid } = this.db
          .prepare(`INSERT INTO reads (time, source, ids_json) VALUES (?, ?, ?)`)
          .run(new Date().toISOString(), source, JSON.stringify(ids));
        this.db
          .prepare(`DELETE FROM reads WHERE id <= ?`)
          .run(Number(lastInsertRowid) - KEPT_READS);
      })
      .immediate();
  }

  /** Newest first. */
  listReads(limit: number): Array<{ time: Date; source: string; ids: string[] }> {
    const rows = this.db
      .prepare(`SELECT time, source, ids_json FROM reads ORDER BY id DESC LIMIT ?`)
      .all(limit) as Array<{ time: string; source: string; ids_json: string }>;
    return rows.map(({ time, source, ids_json }) => ({
      time: new Date(time),
      source,
      ids: JSON.parse(ids_json) as string[],
    }));
  }

  // ── Deletions that wait for the user ─────────────────────────────────────

  /** The same deletion only waits once. */
  addDeletionProposal(proposal: ProposedDeletion): ProposedDeletion {
    return this.db
      .transaction(() => {
        const key = ({ ids }: ProposedDeletion) => [...ids].sort().join();
        const waiting = this.listDeletionProposals().find((other) => key(other) === key(proposal));
        if (waiting) return waiting;
        this.db
          .prepare(
            `INSERT INTO proposals (id, memory_json, source, created_at, replaces_json, kind)
             VALUES (?, '{}', ?, ?, ?, 'deletion')`
          )
          .run(
            proposal.id,
            proposal.source,
            proposal.createdAt.toISOString(),
            JSON.stringify(proposal.ids)
          );
        return proposal;
      })
      .immediate();
  }

  listDeletionProposals(): ProposedDeletion[] {
    const rows = this.db
      .prepare(`SELECT * FROM proposals WHERE kind = 'deletion' ORDER BY created_at`)
      .all() as Row[];
    return rows.map((row) => ({
      id: String(row.id),
      ids: JSON.parse(String(row.replaces_json)) as string[],
      source: String(row.source),
      createdAt: new Date(String(row.created_at)),
    }));
  }

  /** Change the value of a waiting fact, before it is approved. */
  editProposal(id: string, value: string): boolean {
    const changed = this.db
      .transaction(() => {
        const proposal = this.listProposals().find((other) => other.id === id);
        if (!proposal) return false;
        this.db
          .prepare(`UPDATE proposals SET memory_json = ? WHERE id = ?`)
          .run(JSON.stringify({ ...proposal.memory, value }), id);
        this.markRemains();
        return true;
      })
      .immediate();
    this.wipe();
    return changed;
  }

  /**
   * Take back a fact that was just saved: delete it, and make current again what it replaced.
   * Returns false if there is no such fact.
   */
  undoMemory(id: string): boolean {
    const replaced = this.db
      .prepare(`SELECT id FROM memories WHERE replaced_by = ?`)
      .all(id) as Array<{ id: string }>;
    const undone = this.deleteMemories([id]) > 0;
    if (undone) for (const old of replaced) this.restoreMemory(old.id);
    return undone;
  }

  /** Passages without a vector. In any order, so that two processes rarely do the same ones. */
  unindexedPassages(
    model: string,
    limit: number
  ): Array<{ id: number; title: string; place: string; text: string }> {
    return this.db
      .prepare(
        `SELECT p.id, d.title, p.place, p.text FROM passages p
         JOIN documents d ON d.id = p.document_id
         WHERE p.id IN (
           SELECT id FROM passages WHERE embedding_model IS NOT ? ORDER BY random() LIMIT ?
         )`
      )
      .all(model, limit) as Array<{ id: number; title: string; place: string; text: string }>;
  }

  savePassageVector(id: number, model: string, vector: Float32Array): void {
    this.db
      .prepare(`UPDATE passages SET embedding = ?, embedding_model = ? WHERE id = ?`)
      .run(Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength), model, id);
  }

  countPassages(model?: string): number {
    return model === undefined
      ? this.count(`passages`)
      : this.count(`passages WHERE embedding_model = ?`, model);
  }

  /** The passages closest in meaning to the question, best first. */
  searchPassages(
    query: Float32Array,
    model: string,
    limit: number,
    minScore: number,
    project?: string
  ): FoundPassage[] {
    const allowed = project && new Set(this.listDocuments(project).map(({ id }) => id));
    const rows = this.db
      .prepare(`SELECT id, document_id, embedding FROM passages WHERE embedding_model = ?`)
      .iterate(model) as IterableIterator<{ id: number; document_id: string; embedding: Buffer }>;
    const scored: Array<{ id: number; score: number }> = [];
    for (const row of rows) {
      if (allowed && !allowed.has(row.document_id)) continue;
      const vector = toVector(row.embedding);
      let score = 0;
      for (let i = 0; i < query.length; i++) score += query[i] * vector[i];
      if (score >= minScore) scored.push({ id: row.id, score });
    }
    scored.sort((a, b) => b.score - a.score);
    const get = this.db.prepare(
      `SELECT ${PASSAGE_COLUMNS} FROM passages p JOIN documents d ON d.id = p.document_id
       WHERE p.id = ?`
    );
    return scored.slice(0, limit).map(({ id }) => rowToPassage(get.get(id) as Row));
  }

  private matchPassages(
    expression: string | null,
    limit: number,
    project?: string,
    notIndexedBy?: string
  ): FoundPassage[] {
    if (!expression) return [];
    const allowed = project && new Set(this.listDocuments(project).map(({ id }) => id));
    const rows = this.db
      .prepare(
        `SELECT ${PASSAGE_COLUMNS} FROM passages_fts
         JOIN passages p ON p.id = passages_fts.rowid JOIN documents d ON d.id = p.document_id
         WHERE passages_fts MATCH ? AND (? IS NULL OR p.embedding_model IS NOT ?)
         ORDER BY bm25(passages_fts)`
      )
      .iterate(expression, notIndexedBy ?? null, notIndexedBy ?? null) as IterableIterator<Row>;
    const found: FoundPassage[] = [];
    for (const row of rows) {
      if (allowed && !allowed.has(String(row.id))) continue;
      found.push(rowToPassage(row));
      if (found.length === limit) break;
    }
    return found;
  }

  /** By keyword. With `notIndexedBy`, only passages that this model has no vector for yet. */
  searchPassageKeywords(
    query: string,
    limit: number,
    project?: string,
    notIndexedBy?: string
  ): FoundPassage[] {
    return this.matchPassages(anyWordExpression(query), limit, project, notIndexedBy);
  }

  /** Passages with a code from the question. Empty when the code is too common to mean anything. */
  searchPassageCodes(query: string, maxMatches: number, project?: string): FoundPassage[] {
    const matches = this.matchPassages(codeExpression(query), maxMatches + 1, project);
    return matches.length > maxMatches ? [] : matches;
  }

  /** How many documents contain this text anywhere. It has to be in lower case. */
  countDocumentsWith(term: string): number {
    return this.listDocuments().filter(({ id, title, project, about, location }) =>
      [title, project, about, location, this.readDocument(id).text].some((text) =>
        text.toLowerCase().includes(term)
      )
    ).length;
  }

  // ── Proposals ────────────────────────────────────────────────────────────

  /**
   * Queue a fact for approval. If the same fact is already saved or already waiting,
   * nothing is added and that one is returned. A saved fact is queued again if it should
   * now replace others, because that needs approval too.
   */
  addProposal(proposal: ProposedMemory): { saved: Memory } | { waiting: ProposedMemory } {
    return this.db
      .transaction(() => {
        const saved = this.findSame(proposal.memory);
        if (saved && proposal.replaces.length === 0) return { saved };
        const key = this.factKeys(proposal.memory).join('\n');
        const waiting = this.listProposals().find(
          (p) => this.factKeys(p.memory).join('\n') === key
        );
        if (waiting) {
          if (proposal.replaces.length === 0) return { waiting };
          this.db
            .prepare(`UPDATE proposals SET replaces_json = ? WHERE id = ?`)
            .run(JSON.stringify(proposal.replaces), waiting.id);
          return { waiting: { ...waiting, replaces: proposal.replaces } };
        }
        this.db
          .prepare(
            `INSERT INTO proposals (id, memory_json, source, created_at, replaces_json)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(
            proposal.id,
            JSON.stringify(proposal.memory),
            proposal.memory.source,
            proposal.createdAt.toISOString(),
            JSON.stringify(proposal.replaces)
          );
        return { waiting: proposal };
      })
      .immediate();
  }

  listProposals(): ProposedMemory[] {
    const rows = this.db
      .prepare(`SELECT * FROM proposals WHERE kind = 'fact' ORDER BY created_at`)
      .all() as Row[];
    return rows.map(rowToProposal);
  }

  /**
   * Queue a work note for approval. A waiting note with the same title and project is updated
   * instead, so a corrected note does not have to be approved twice.
   */
  addNoteProposal(proposal: ProposedNote): ProposedNote {
    this.db
      .transaction(() => {
        const key = ({ note }: ProposedNote) => `${nameKey(note.project)}\n${nameKey(note.title)}`;
        for (const waiting of this.listNoteProposals()) {
          if (key(waiting) === key(proposal)) this.removeProposal(waiting.id);
        }
        this.db
          .prepare(
            `INSERT INTO proposals (id, memory_json, source, created_at, replaces_json, kind)
             VALUES (?, ?, ?, ?, ?, 'note')`
          )
          .run(
            proposal.id,
            JSON.stringify(proposal.note),
            proposal.note.source,
            proposal.createdAt.toISOString(),
            JSON.stringify(proposal.done)
          );
      })
      .immediate();
    this.wipe();
    return proposal;
  }

  listNoteProposals(): ProposedNote[] {
    const rows = this.db
      .prepare(`SELECT * FROM proposals WHERE kind = 'note' ORDER BY created_at`)
      .all() as Row[];
    return rows.map(rowToNoteProposal);
  }

  /** Like approveProposal, for work notes. `done` are the open items the user agreed to close. */
  approveNote(id: string, factLimit = 0, done: string[] = []): WorkNote | null {
    return this.db
      .transaction(() => {
        const row = this.db
          .prepare(`SELECT * FROM proposals WHERE id = ? AND kind = 'note'`)
          .get(id) as Row | undefined;
        if (!row) return null;
        const note = this.insertNote(rowToNoteProposal(row).note, factLimit, done);
        // The text is still there as a note, so there is nothing to wipe.
        this.db.prepare(`DELETE FROM proposals WHERE id = ?`).run(id);
        return note;
      })
      .immediate();
  }

  /**
   * Move a proposal into the vault in one step, in place of the facts the user chose to replace.
   * Returns null if it is no longer pending.
   */
  approveProposal(id: string, factLimit = 0, replaces: string[] = []): Memory | null {
    return this.db
      .transaction(() => {
        const row = this.db
          .prepare(`SELECT * FROM proposals WHERE id = ? AND kind = 'fact'`)
          .get(id) as Row | undefined;
        if (!row) return null;
        const { memory } = this.insertMemory(rowToProposal(row).memory, factLimit, replaces);
        this.db.prepare(`DELETE FROM proposals WHERE id = ?`).run(id);
        return memory;
      })
      .immediate();
  }

  deleteProposal(id: string): boolean {
    const deleted = this.db.transaction(() => this.removeProposal(id)).immediate();
    this.wipe();
    return deleted;
  }

  private removeProposal(id: string): boolean {
    const { changes } = this.db.prepare(`DELETE FROM proposals WHERE id = ?`).run(id);
    if (changes > 0) this.markRemains();
    return changes > 0;
  }

  // ── Settings shared by all processes ─────────────────────────────────────

  getMeta(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM meta WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`).run(key, value);
  }

  stats(model: string): VaultStats {
    return {
      totalMemories: this.countMemories(),
      indexedMemories: this.countIndexed(model),
      replacedMemories: this.count(`memories WHERE ended_at IS NOT NULL`),
      workNotes: this.count(`notes`),
      documents: this.count(`documents`),
      passages: this.countPassages(),
      indexedPassages: this.countPassages(model),
      pendingProposals: this.count(`proposals`),
    };
  }
}
