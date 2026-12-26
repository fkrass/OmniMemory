import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotePart, WorkNote, StoredDocument } from '../core/types.js';
import { makeMemory, makeTempDir } from '../testing/helpers.js';
import { copyLegacyDatabase } from './copy-database.js';
import { SCHEMA_VERSION, SqliteStore } from './sqlite-store.js';

const run = promisify(execFile);

/** A database as version 1.0.0 of OmniMemory left it. */
function createOldDatabase(path: string, schemaVersion: 1 | 2): void {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE memories (
      id TEXT PRIMARY KEY, entity TEXT NOT NULL, relationship TEXT NOT NULL, value TEXT NOT NULL,
      confidence REAL NOT NULL, source TEXT NOT NULL, timestamp TEXT NOT NULL, tier TEXT NOT NULL,
      last_accessed TEXT
    );
    CREATE INDEX idx_memories_entity ON memories(entity);
    CREATE INDEX idx_memories_relationship ON memories(relationship);
    CREATE INDEX idx_memories_timestamp ON memories(timestamp);
    CREATE TABLE proposals (
      id TEXT PRIMARY KEY, memory_json TEXT NOT NULL, source TEXT NOT NULL,
      trust_score REAL NOT NULL, requires_approval INTEGER NOT NULL, created_at TEXT
    );
    INSERT INTO memories VALUES
      ('m1', 'User', 'lives_in', 'Toronto', 0.9, 'user_input', '2026-01-02T03:04:05.000Z', 'hot', NULL),
      ('m2', 'Project Atlas', 'uses', 'PostgreSQL', 0.8, 'claude', '2026-01-03T03:04:05.000Z', 'cold', NULL);
  `);
  db.prepare(
    `INSERT INTO proposals VALUES ('p1', ?, 'claude', 0.6, 1, '2026-01-04T00:00:00.000Z')`
  ).run(
    JSON.stringify({
      id: 'p1',
      entity: 'User',
      relationship: 'drinks',
      value: 'coffee',
      confidence: 0.7,
      source: 'claude',
      timestamp: '2026-01-04T00:00:00.000Z',
      tier: 'hot',
    })
  );
  if (schemaVersion === 2) {
    db.exec(`
      ALTER TABLE memories ADD COLUMN embedding BLOB;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta VALUES ('schema_version', '2');
      UPDATE memories SET embedding = zeroblob(512);
    `);
  }
  db.close();
}

/** Turn a current database back into an earlier version. */
function downgrade(path: string, version: number): void {
  const undo: Record<number, string> = {
    8: `DROP TABLE reads;`,
    7: `DROP TABLE documents; DROP TABLE passages; DROP TABLE passages_fts;`,
    6: `DROP TABLE name_links;`,
    5: `DROP INDEX idx_memories_note;
        DROP TABLE notes;
        ALTER TABLE memories DROP COLUMN note_id;
        ALTER TABLE memories DROP COLUMN note_part;
        ALTER TABLE proposals DROP COLUMN kind;`,
    4: `ALTER TABLE memories DROP COLUMN ended_at;
        ALTER TABLE memories DROP COLUMN replaced_by;
        ALTER TABLE proposals DROP COLUMN replaces_json;`,
  };
  const db = new Database(path);
  for (let current = SCHEMA_VERSION; current > version; current--) db.exec(undo[current]);
  db.prepare(`UPDATE meta SET value = ? WHERE key = 'schema_version'`).run(String(version));
  db.close();
}

/** A copy without pending changes in a second file. */
function copyOf(path: string): string {
  const db = new Database(path);
  db.prepare(`VACUUM INTO ?`).run(`${path}.copy`);
  db.close();
  return `${path}.copy`;
}

function makeDocument(id: string, overrides: Partial<StoredDocument> = {}): StoredDocument {
  return {
    id,
    title: 'Study',
    project: 'Atlas',
    about: 'Why people leave',
    kind: 'copy',
    location: '',
    length: 0,
    source: 'test',
    timestamp: new Date(),
    ...overrides,
  };
}

function makeNote(id: string, open: string[] = []): WorkNote {
  const timestamp = new Date();
  const base = { entity: 'Atlas', confidence: 0.8, source: 'test', timestamp };
  const part = (name: NotePart, value: string, index = 0) => ({
    ...base,
    id: `${id}-${name}${index}`,
    relationship: name,
    value,
    note: { id, title: `Title ${id}`, part: name },
  });
  return {
    id,
    title: `Title ${id}`,
    project: 'Atlas',
    source: 'test',
    timestamp,
    parts: [part('result', `Result ${id}`), ...open.map((text, i) => part('open', text, i))],
  };
}

describe('SqliteStore', () => {
  let temp: ReturnType<typeof makeTempDir>;
  let path: string;
  const open: SqliteStore[] = [];

  function openStore(file = path): SqliteStore {
    const store = new SqliteStore(file);
    open.push(store);
    return store;
  }

  beforeEach(() => {
    temp = makeTempDir();
    path = join(temp.dir, 'omnimemory.db');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    for (const store of open.splice(0)) store.close();
    temp.remove();
    vi.restoreAllMocks();
  });

  it('keeps facts after reopening', () => {
    const first = openStore();
    first.addMemory(makeMemory({ id: 'm1', value: 'coffee' }));
    const again = openStore();
    expect(again.findMemories().map((m) => m.value)).toEqual(['coffee']);
    expect(again.vaultId).toBe(first.vaultId);
    expect(again.vaultId).not.toBe('');
  });

  it('stores the same fact only once, whatever its spelling', () => {
    const store = openStore();
    store.addMemory(makeMemory({ id: 'm1', entity: 'Project Atlas', value: 'Tea' }));
    const second = store.addMemory(
      makeMemory({ id: 'm2', entity: 'project_atlas', value: ' tea ' })
    );
    expect(second).toMatchObject({ duplicate: true, memory: { id: 'm1' } });
    expect(store.countMemories()).toBe(1);
  });

  it('refuses new facts at the limit, but still accepts known ones', () => {
    const store = openStore();
    store.addMemory(makeMemory({ id: 'm1' }), 1);
    expect(() => store.addMemory(makeMemory({ id: 'm2', value: 'milk' }), 1)).toThrow(/Fact limit/);
    expect(store.addMemory(makeMemory({ id: 'm3' }), 1).duplicate).toBe(true);
  });

  it('removes deleted facts from keyword search too', () => {
    const store = openStore();
    store.addMemory(makeMemory({ id: 'm1' }));
    expect(store.deleteMemories(['m1', 'unknown'])).toBe(1);
    expect(store.searchKeywords('tea', {}, 10)).toEqual([]);
  });

  it('finds words in English, German and Chinese', () => {
    const store = openStore();
    store.addMemory(makeMemory({ id: 'en', value: 'long meetings' }));
    store.addMemory(
      makeMemory({ id: 'de', entity: 'Anna', relationship: 'wohnt in', value: 'München' })
    );
    store.addMemory(
      makeMemory({ id: 'zh', entity: '王伟', relationship: '居住在', value: '上海' })
    );
    const ids = (query: string) => store.searchKeywords(query, {}, 10).map((m) => m.id);
    expect(ids('meeting')).toEqual(['en']);
    expect(ids('Wer wohnt in Munchen?')).toEqual(['de']);
    expect(ids('谁住在上海？')).toEqual(['zh']);
  });

  it('looks up codes literally, and ignores codes that many facts share', () => {
    const store = openStore();
    for (let i = 0; i < 5; i++) {
      store.addMemory(
        makeMemory({ id: `i${i}`, entity: `Invoice INV-204${i}`, value: 'due 2027' })
      );
    }
    expect(store.searchCodes('is INV-2041 paid', {}, 3).map((m) => m.id)).toEqual(['i1']);
    expect(store.searchCodes('what is due in 2027', {}, 3)).toEqual([]);
  });

  it('ranks by vector and ignores vectors of another model', () => {
    const store = openStore();
    for (const id of ['a', 'b', 'c']) store.addMemory(makeMemory({ id, value: id }));
    store.saveVector('a', 'new', Float32Array.from([1, 0]));
    store.saveVector('b', 'new', Float32Array.from([0.6, 0.8]));
    store.saveVector('c', 'old', Float32Array.from([1, 0]));
    const found = store.searchVectors(Float32Array.from([0, 1]), 'new', {}, 10);
    expect(found.map(({ memory }) => memory.id)).toEqual(['b', 'a']);
    expect(found[0].score).toBeCloseTo(0.8);
    expect(store.unindexedMemories('new', 10).map((m) => m.id)).toEqual(['c']);
  });

  it('applies filters regardless of case and underscores', () => {
    const store = openStore();
    store.addMemory(makeMemory({ id: 'a', relationship: 'works_on', value: 'Atlas' }));
    store.addMemory(makeMemory({ id: 'b' }));
    expect(
      store.findMemories({ entity: 'user', relationship: 'Works on' }).map((m) => m.id)
    ).toEqual(['a']);
  });

  it('approves a proposal exactly once', () => {
    const store = openStore();
    const memory = makeMemory({ id: 'p1' });
    store.addProposal({ id: 'p1', memory, createdAt: memory.timestamp, replaces: [] });
    expect(openStore().approveProposal('p1')?.value).toBe('tea');
    expect(store.approveProposal('p1')).toBeNull();
    expect(store.stats('any')).toEqual({
      totalMemories: 1,
      workNotes: 0,
      documents: 0,
      passages: 0,
      indexedPassages: 0,
      replacedMemories: 0,
      indexedMemories: 0,
      pendingProposals: 0,
    });
  });

  it('keeps the proposal when it cannot be approved', () => {
    const store = openStore();
    store.addMemory(makeMemory({ id: 'm1', value: 'milk' }));
    const memory = makeMemory({ id: 'p1' });
    store.addProposal({ id: 'p1', memory, createdAt: memory.timestamp, replaces: [] });
    expect(() => store.approveProposal('p1', 1)).toThrow(/Fact limit/);
    expect(store.listProposals()).toHaveLength(1);
  });

  it('does not queue a fact that is already saved or waiting', () => {
    const store = openStore();
    const propose = (id: string, value: string) => {
      const memory = makeMemory({ id, value });
      return store.addProposal({ id, memory, createdAt: memory.timestamp, replaces: [] });
    };
    propose('p1', 'milk');
    expect(propose('p2', 'Milk')).toMatchObject({ waiting: { id: 'p1' } });
    store.addMemory(makeMemory({ id: 'm1' }));
    expect(propose('p3', 'tea')).toMatchObject({ saved: { id: 'm1' } });
    expect(store.listProposals()).toHaveLength(1);
  });

  it.each([1, 2] as const)('upgrades a version %i database and keeps a backup', (version) => {
    createOldDatabase(path, version);
    const store = openStore();
    expect(store.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
    expect(store.findMemories().map((m) => m.id)).toEqual(['m2', 'm1']);
    expect(store.findMemories()[1].timestamp.toISOString()).toBe('2026-01-02T03:04:05.000Z');
    expect(store.listProposals()[0].memory.value).toBe('coffee');
    // Old vectors came from another method, so every fact needs a new one.
    expect(store.unindexedMemories('fake-1', 10)).toHaveLength(2);
    expect(store.searchKeywords('toronto', {}, 5).map((m) => m.id)).toEqual(['m1']);
    expect(store.factsNaming('project atlas').map((m) => m.id)).toEqual(['m2']);

    const backup = new Database(`${path}.backup-v${version}`, { readonly: true });
    expect(backup.prepare(`SELECT COUNT(*) AS n FROM memories WHERE tier <> ''`).get()).toEqual({
      n: 2,
    });
    backup.close();
  });

  it.each([3, 4, 5, 6, 7])(
    'upgrades a version %i database, with vectors and waiting facts',
    (version) => {
      const first = openStore();
      first.addMemory(makeMemory({ id: 'm1' }));
      first.saveVector('m1', 'fake-1', Float32Array.from([1, 0]));
      const memory = makeMemory({ id: 'p1', value: 'milk' });
      first.addProposal({ id: 'p1', memory, createdAt: memory.timestamp, replaces: [] });
      downgrade(path, version);

      const store = openStore();
      expect(store.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
      expect(store.countIndexed('fake-1')).toBe(1);
      expect(store.listProposals()).toMatchObject([{ id: 'p1', replaces: [] }]);
      expect(existsSync(`${path}.backup-v${version}`)).toBe(true);
    }
  );

  describe('names that mean the same', () => {
    const add = (store: SqliteStore, entity: string, relationship: string, value: string) =>
      store.addMemory(makeMemory({ id: `${entity}/${value}`, entity, relationship, value }));

    it('share their facts, before and after they are linked', () => {
      const store = openStore();
      add(store, 'Atlas', 'deadline', '15 March');
      add(store, 'User', 'works_on', 'Atlas');
      add(store, 'Project Atlas', 'owner', 'Priya');
      store.linkNames('Atlas', 'Project Atlas', true);
      add(store, 'atlas', 'uses', 'SQLite');
      for (const entity of ['Atlas', 'Project_Atlas']) {
        expect(store.findMemories({ entity })).toHaveLength(3);
        expect(store.factsNaming(store.keyOf(entity))).toHaveLength(4);
      }
      // The names themselves stay as they were written.
      expect(store.findMemories({ entity: 'Atlas' }).map((m) => m.entity)).toContain('Atlas');
      expect(openStore().keyOf('Atlas')).toBe('project atlas');
      expect(add(store, 'Project Atlas', 'deadline', '15 March').duplicate).toBe(true);
    });

    it('can be separated again', () => {
      const store = openStore();
      add(store, 'Atlas', 'deadline', '15 March');
      add(store, 'Project Atlas', 'owner', 'Priya');
      store.linkNames('Atlas', 'Project Atlas', true);
      expect(store.unlinkNames('Atlas', 'Project Atlas')).toBe(true);
      expect(store.findMemories({ entity: 'Atlas' }).map((m) => m.value)).toEqual(['15 March']);
      expect(store.findMemories({ entity: 'Project Atlas' })).toHaveLength(1);
      expect(store.unlinkNames('Atlas', 'Project Atlas')).toBe(false);
    });

    it('can form chains, but no circles', () => {
      const store = openStore();
      for (const name of ['A1x', 'B1x', 'C1x']) add(store, name, 'is', name.toLowerCase() + '!');
      store.linkNames('A1x', 'B1x', true);
      store.linkNames('B1x', 'C1x', true);
      store.linkNames('C1x', 'A1x', true);
      expect(store.findMemories({ entity: 'A1x' })).toHaveLength(3);
      store.unlinkNames('B1x', 'C1x');
      expect(store.findMemories({ entity: 'A1x' })).toHaveLength(2);
      expect(store.findMemories({ entity: 'C1x' })).toHaveLength(1);
    });

    it('keep the older of two facts that become the same, until they are separated', () => {
      const store = openStore();
      const at = (id: string, day: string, entity: string, value = '15 March') =>
        store.addMemory(
          makeMemory({ id, entity, relationship: 'deadline', value, timestamp: new Date(day) })
        );
      at('newer', '2026-02-02', 'Atlas');
      at('older', '2026-01-01', 'Project Atlas');
      at('other', '2026-01-01', 'Atlas', 'or a week later');
      add(store, 'User', 'works_on', 'Atlas');
      add(store, 'User', 'works on', 'project_atlas');
      store.linkNames('Atlas', 'Project Atlas', true);

      const current = () =>
        store
          .findMemories()
          .map((m) => m.id)
          .sort();
      expect(current()).toEqual(['User/Atlas', 'older', 'other']);
      expect(store.endedMemories()).toContainEqual(
        expect.objectContaining({ id: 'newer', replacedBy: 'older' })
      );

      store.unlinkNames('Atlas', 'Project Atlas');
      expect(current()).toEqual(['User/Atlas', 'User/project_atlas', 'newer', 'older', 'other']);
      expect(store.endedMemories()).toEqual([]);
      expect(store.findMemories({ entity: 'Atlas', relationship: 'deadline' })).toHaveLength(2);
    });

    it('bring back only what the link had moved to history', () => {
      const store = openStore();
      add(store, 'Atlas', 'deadline', '15 March');
      add(store, 'Project Atlas', 'deadline', '15 March');
      add(store, 'Atlas', 'owner', 'Priya');
      store.linkNames('Atlas', 'Project Atlas', true);
      const change = (relationship: string, value: string, old: string) =>
        store.addMemory(makeMemory({ id: value, entity: 'Atlas', relationship, value }), 0, [old]);
      change('owner', 'Ben', 'Atlas/Priya');
      change('deadline', '20 March', 'Atlas/15 March');

      store.unlinkNames('Atlas', 'Project Atlas');
      expect(store.findMemories({ entity: 'Project Atlas' }).map((m) => m.value)).toEqual([
        '15 March',
      ]);
      expect(store.endedMemories().map((m) => m.id)).toEqual(['Atlas/15 March', 'Atlas/Priya']);
    });

    it('lose no fact when links in a chain are undone one by one', () => {
      const store = openStore();
      for (const name of ['A1x', 'B1x', 'C1x']) add(store, name, 'is', 'ready');
      store.linkNames('B1x', 'C1x', true);
      store.linkNames('A1x', 'B1x', true);
      expect(store.countMemories()).toBe(1);
      store.unlinkNames('B1x', 'C1x');
      expect(store.countMemories()).toBe(2);
      store.unlinkNames('A1x', 'B1x');
      expect(store.countMemories()).toBe(3);
      expect(store.endedMemories()).toEqual([]);
    });

    it('stay apart when the user says so', () => {
      const store = openStore();
      add(store, 'Atlas', 'deadline', '15 March');
      store.linkNames('Atlas', 'Project Atlas', false);
      expect(store.keyOf('Atlas')).toBe('atlas');
      expect(store.nameLinks()).toEqual([{ name: 'Atlas', target: 'Project Atlas', same: false }]);
    });
  });

  describe('exported data', () => {
    function fill(store: SqliteStore): void {
      store.addMemory(makeMemory({ id: 'old', value: 'coffee' }));
      store.addMemory(makeMemory({ id: 'new', value: 'tea' }), 0, ['old']);
      store.saveVector('new', 'fake-1', Float32Array.from([1, 0]));
      store.addNote(makeNote('n1', ['Order desks']));
      store.linkNames('Atlas', 'Project Atlas', true);
      const memory = makeMemory({ id: 'p1', value: 'milk' });
      store.addProposal({ id: 'p1', memory, createdAt: memory.timestamp, replaces: ['new'] });
      store.addDocument(makeDocument('d1', { length: 13 }), 'Parents leave');
      for (const { id } of store.unindexedPassages('fake-1', 1)) {
        store.savePassageVector(id, 'fake-1', Float32Array.from([1, 0]));
      }
    }

    it('restores everything into an empty database', () => {
      const first = openStore();
      fill(first);
      const second = openStore(join(temp.dir, 'second.db'));
      expect(second.importData(first.exportData())).toEqual({
        facts: 4,
        notes: 1,
        documents: 1,
      });
      expect(second.findMemories()).toEqual(first.findMemories());
      expect(second.endedMemories()).toEqual(first.endedMemories());
      expect(second.listNotes()).toEqual(first.listNotes());
      expect(second.listProposals()).toEqual(first.listProposals());
      expect(second.nameLinks()).toEqual(first.nameLinks());
      expect(second.countIndexed('fake-1')).toBe(1);
      expect(second.searchKeywords('desks', { entity: 'atlas' }, 5)).toHaveLength(1);
      expect(second.listDocuments()).toEqual(first.listDocuments());
      expect(second.readDocument('d1')).toEqual({ text: 'Parents leave', next: null });
      expect([second.countPassages(), second.countPassages('fake-1')]).toEqual([2, 1]);
      expect(second.searchPassageKeywords('parents', 5)).toHaveLength(1);
      expect(second.vaultId).not.toBe(first.vaultId);
      expect(readdirSync(temp.dir).filter((name) => name.includes('export'))).toEqual([]);
    });

    it('adds only what is missing, and changes nothing', () => {
      const store = openStore();
      fill(store);
      const data = store.exportData();
      store.deleteMemories(['n1-open0']);
      store.restoreMemory('old');
      expect(store.importData(data)).toEqual({ facts: 1, notes: 0, documents: 0 });
      expect(store.findMemories({ entity: 'User' })).toHaveLength(2);

      const other = openStore(join(temp.dir, 'other.db'));
      other.addMemory(makeMemory({ id: 'x', value: 'Tea' }));
      other.importData(data);
      expect(other.findMemories({ entity: 'User' }).map((m) => m.id)).toEqual(['x']);

      // The same text, saved separately on another computer.
      const third = openStore(join(temp.dir, 'third.db'));
      third.addDocument(makeDocument('mine', { length: 13, kind: 'original' }), 'Parents leave');
      expect(third.importData(data)).toMatchObject({ documents: 0 });
      expect(third.listDocuments().map(({ id }) => id)).toEqual(['mine']);
    });

    it('does not add a fact twice that both databases have under linked names', () => {
      const first = openStore();
      const deadline = (id: string, entity: string) =>
        makeMemory({ id, entity, relationship: 'deadline', value: 'May' });
      first.addMemory(deadline('a', 'Atlas'));
      first.linkNames('Atlas', 'Project Atlas', true);
      const second = openStore(join(temp.dir, 'second.db'));
      second.addMemory(deadline('b', 'Project Atlas'));
      second.addMemory(deadline('c', 'Atlas'));
      second.importData(first.exportData());
      expect(second.findMemories().map((m) => m.id)).toEqual(['b']);
      second.unlinkNames('Atlas', 'Project Atlas');
      expect(second.countMemories()).toBe(2);
    });

    it('can come from an earlier version, but not from a later one', () => {
      openStore().addMemory(makeMemory({ id: 'm1' }));
      downgrade(path, 3);
      const target = openStore(join(temp.dir, 'target.db'));
      expect(target.importData(readFileSync(copyOf(path)))).toEqual({
        facts: 1,
        notes: 0,
        documents: 0,
      });

      const store = openStore();
      store.setMeta('schema_version', '99');
      expect(() => target.importData(store.exportData())).toThrow(/newer version/);
    });
  });

  describe('work notes', () => {
    it('are saved with parts that can be searched like facts', () => {
      const store = openStore();
      store.addNote(makeNote('n1', ['Order desks']));
      expect(store.searchKeywords('desks', {}, 5)).toMatchObject([
        { entity: 'Atlas', note: { id: 'n1', title: 'Title n1', part: 'open' } },
      ]);
      expect(openStore().getNote('n1')).toMatchObject({
        project: 'Atlas',
        parts: [{ value: 'Result n1' }, { value: 'Order desks' }],
      });
      expect(store.stats('any')).toMatchObject({ totalMemories: 2, workNotes: 1 });
    });

    it('close the open items they finished', () => {
      const store = openStore();
      store.addNote(makeNote('n1', ['Order desks', 'Paint walls']));
      store.addNote(makeNote('n2'), 0, ['n1-open0']);
      expect(store.findMemories({ relationship: 'open' }).map((m) => m.value)).toEqual([
        'Paint walls',
      ]);
      const [ended] = store.endedMemories();
      expect(ended).toMatchObject({ value: 'Order desks', endedAt: expect.any(Date) });
      expect(ended.replacedBy).toBeUndefined();
    });

    it('are saved completely or not at all', () => {
      const store = openStore();
      store.addNote(makeNote('n1', ['Order desks']));
      expect(() => store.addNote(makeNote('n2', ['a', 'b']), 3, ['n1-open0'])).toThrow(
        /Fact limit/
      );
      expect(store.listNotes().map((n) => n.id)).toEqual(['n1']);
      expect(store.endedMemories()).toEqual([]);
    });

    it('disappear with their last part', () => {
      const store = openStore();
      store.addNote(makeNote('n1', ['Order desks']));
      store.deleteMemories(['n1-result0']);
      expect(store.listNotes()).toHaveLength(1);
      store.deleteMemories(['n1-open0']);
      expect(store.listNotes()).toEqual([]);
    });

    it('wait for approval, and a corrected note takes the place of the first one', () => {
      const store = openStore();
      const propose = (id: string, note: WorkNote) =>
        store.addNoteProposal({ id, note, createdAt: note.timestamp, done: [] });
      propose('p1', makeNote('n1'));
      propose('p2', { ...makeNote('n1', ['Order desks']), title: ' title N1' });
      expect(store.listNoteProposals()).toMatchObject([{ id: 'p2', note: { parts: [{}, {}] } }]);
      expect(store.listProposals()).toEqual([]);
      expect(store.approveProposal('p2')).toBeNull();

      const memory = makeMemory({ id: 'fact' });
      store.addProposal({ id: 'fact', memory, createdAt: memory.timestamp, replaces: [] });
      expect(store.approveNote('fact')).toBeNull();
      expect(store.approveNote('p2')?.timestamp).toBeInstanceOf(Date);
      expect(store.approveNote('p2')).toBeNull();
      expect(store.stats('any')).toMatchObject({ workNotes: 1, pendingProposals: 1 });
    });
  });

  describe('documents', () => {
    const text = `# Method\n\n${'We asked parents. '.repeat(60)}\n\n# Result\n\n${'They leave. '.repeat(60)}Invoice INV-2041.`;

    it('can be read in parts that make up the whole text', () => {
      const store = openStore();
      store.addDocument(makeDocument('d'), text);
      let [read, from]: [string, number | null] = ['', 0];
      let parts = 0;
      while (from !== null) {
        const part: { text: string; next: number | null } = store.readDocument('d', from, 1000);
        [read, from] = [read + part.text, part.next];
        parts += 1;
      }
      expect(read).toBe(text);
      expect(parts).toBeGreaterThan(1);
      expect(store.readDocument('d', 999)).toEqual({ text: '', next: null });
    });

    it('are found by keyword, code and meaning, also under a linked project name', () => {
      const store = openStore();
      store.addDocument(makeDocument('d'), text);
      store.addDocument(makeDocument('other', { project: 'Orion', title: 'Plan' }), 'They leave.');
      expect(store.searchPassageKeywords('who leaves', 9).map((p) => p.document.id)).toContain('d');
      expect(store.searchPassageCodes('what is INV-2041', 3)).toMatchObject([
        { document: { id: 'd' }, place: 'Result' },
      ]);
      for (const { id } of store.unindexedPassages('fake-1', 99)) {
        store.savePassageVector(id, 'fake-1', Float32Array.from([1, 0]));
      }
      const query = Float32Array.from([1, 0]);
      store.linkNames('Atlas', 'Project Atlas', true);
      const ids = (project?: string) => [
        ...new Set(
          store.searchPassages(query, 'fake-1', 99, 0.5, project).map((p) => p.document.id)
        ),
      ];
      expect(ids().sort()).toEqual(['d', 'other']);
      expect(ids('project atlas')).toEqual(['d']);
      expect(store.searchPassages(query, 'fake-1', 99, 1.1)).toEqual([]);
      expect(store.searchPassages(query, 'other-model', 99, 0)).toEqual([]);
    });

    it('keep both versions if the user wants', () => {
      const store = openStore();
      store.addDocument(makeDocument('old'), 'old text');
      const document = makeDocument('new');
      const replaces = store.findVersions(document).map(({ id }) => id);
      expect(replaces).toEqual(['old']);
      const proposal = { id: 'new', document, text: 'new', createdAt: new Date(), replaces };
      store.addDocumentProposal(proposal);
      expect(store.approveDocument('new', false)).toMatchObject({ id: 'new' });
      expect(store.listDocuments().map(({ id }) => id)).toEqual(['new', 'old']);
      expect(store.approveDocument('new', false)).toBeNull();
    });
  });

  describe('deleted text', () => {
    /**
     * Names of the files that have the text. Part of a word, because the index shortens words.
     * The -shm file only has page numbers, and Windows does not let us read it while it is in use.
     */
    const filesWith = (text: string) =>
      readdirSync(temp.dir)
        .filter((name) => !name.endsWith('-shm'))
        .filter((name) => readFileSync(join(temp.dir, name)).includes(text));
    const proposal = (id: string, value: string) => {
      const memory = makeMemory({ id, value });
      return { id, memory, createdAt: memory.timestamp, replaces: [] };
    };
    const documentProposal = (id: string, text: string, replaces: string[] = []) => {
      const document = makeDocument(id);
      return { id, document, text, createdAt: document.timestamp, replaces };
    };
    const noteProposal = (id: string, open: string) => {
      const note = { ...makeNote(id, [open]), title: 'Same title' };
      return { id, note, createdAt: note.timestamp, done: [] };
    };

    it.each<[string, (store: SqliteStore) => void, (store: SqliteStore) => void]>([
      [
        'a fact',
        (store) => store.addMemory(makeMemory({ id: 'm', value: 'zqxkwyjibo' })),
        (store) => store.deleteMemories(['m']),
      ],
      [
        'an outdated fact',
        (store) => {
          store.addMemory(makeMemory({ id: 'm', value: 'zqxkwyjibo' }));
          store.addMemory(makeMemory({ id: 'new', value: 'tea' }), 0, ['m']);
        },
        (store) => store.deleteMemories(['m']),
      ],
      [
        'a work note',
        (store) => store.addNote({ ...makeNote('n', ['zqxkwyjibo']), title: 'zqxkwyjibo' }),
        (store) => store.deleteMemories(['n-result0', 'n-open0']),
      ],
      [
        'a rejected fact',
        (store) => store.addProposal(proposal('p', 'zqxkwyjibo')),
        (store) => store.deleteProposal('p'),
      ],
      [
        'a rejected note',
        (store) => store.addNoteProposal(noteProposal('p', 'zqxkwyjibo')),
        (store) => store.deleteProposal('p'),
      ],
      [
        'the first version of a waiting note',
        (store) => store.addNoteProposal(noteProposal('p1', 'zqxkwyjibo')),
        (store) => store.addNoteProposal(noteProposal('p2', 'Order desks')),
      ],
      [
        'an approved fact',
        (store) => {
          store.addProposal(proposal('p', 'zqxkwyjibo'));
          store.approveProposal('p');
        },
        (store) => store.deleteMemories(['p']),
      ],
      [
        'a document',
        (store) => {
          store.addDocument(makeDocument('d', { about: 'zqxkwyjibo' }), 'zqxkwyjibo '.repeat(500));
          for (const { id } of store.unindexedPassages('fake-1', 3)) {
            store.savePassageVector(id, 'fake-1', Float32Array.from([1, 0]));
          }
        },
        (store) => store.deleteDocument('d'),
      ],
      [
        'a rejected document',
        (store) => store.addDocumentProposal(documentProposal('p', 'zqxkwyjibo')),
        (store) => store.deleteProposal('p'),
      ],
      [
        'the first version of a waiting document',
        (store) => store.addDocumentProposal(documentProposal('p1', 'zqxkwyjibo')),
        (store) => store.addDocumentProposal(documentProposal('p2', 'Parents leave')),
      ],
      [
        'a replaced document',
        (store) => {
          store.addDocument(makeDocument('d'), 'zqxkwyjibo');
          store.addDocumentProposal(documentProposal('p', 'Parents leave', ['d']));
        },
        (store) => store.approveDocument('p', true),
      ],
      [
        'a name',
        (store) => store.linkNames('zqxkwyjibo', 'Atlas', false),
        (store) => store.unlinkNames('zqxkwyjibo', 'Atlas'),
      ],
    ])('of %s is in no file, also while another copy runs', (_name, add, remove) => {
      const store = openStore();
      const other = openStore();
      add(store);
      other.findMemories();
      expect(filesWith('kwyjibo')).not.toEqual([]);
      remove(store);
      expect(filesWith('kwyjibo')).toEqual([]);
      other.addMemory(makeMemory({ id: 'later', value: 'milk' }));
      expect(store.searchKeywords('milk', {}, 5)).toHaveLength(1);
      for (const opened of open.splice(0)) opened.close();
      expect(filesWith('kwyjibo')).toEqual([]);
    });

    it('of a corrected fact is in no file, history or index', () => {
      const store = openStore();
      const other = openStore();
      store.addMemory(makeMemory({ id: 'm', entity: 'Atlas', value: 'zqxkwyjibo' }));
      store.addMemory(makeMemory({ id: 'm2', entity: 'Project Atlas', value: 'zqxkwyjibo' }));
      store.linkNames('Atlas', 'Project Atlas', true);
      other.editMemory('m', { entity: 'Atlas', relationship: 'prefers', value: 'tea' });
      expect(filesWith('kwyjibo')).toEqual([]);
      expect(store.searchKeywords('zqxkwyjibo', {}, 5)).toEqual([]);
      // The second fact had the same mistake. It comes back corrected, under its own name.
      store.unlinkNames('Atlas', 'Project Atlas');
      expect(store.findMemories().map((m) => `${m.entity} ${m.value}`)).toEqual([
        'Project Atlas tea',
        'Atlas tea',
      ]);
    });

    it('is gone among many facts, where SQLite moves rows around', () => {
      const store = openStore();
      const word = () => [...randomBytes(14)].map((n) => 'bcdfghjklmnpqrtv'[n & 15]).join('');
      const facts = Array.from({ length: 300 }, (_, i) => {
        const [entity, first, last] = [word(), word(), word()];
        const value = `${first} ${'and more '.repeat(i % 40)} ${last}`;
        store.addMemory(makeMemory({ id: `m${i}`, entity, value }));
        if (i % 3) store.saveVector(`m${i}`, 'fake-1', new Float32Array(768).fill(i));
        return { id: `m${i}`, words: [entity, first, last] };
      });
      const deleted = facts.filter((_, i) => i % 2);
      store.deleteMemories(deleted.map((fact) => fact.id));
      const words = deleted.flatMap((fact) => fact.words.map((text) => text.slice(3)));
      expect(words.filter((text) => filesWith(text).length > 0)).toEqual([]);
      expect(store.countMemories()).toBe(150);
    });

    it('is removed later when another program is reading, and the file does not grow', async () => {
      const store = openStore();
      store.addMemory(makeMemory({ id: 'm', value: 'zqxkwyjibo' }));
      const reader = new Database(path);
      reader.exec('BEGIN');
      reader.prepare('SELECT * FROM memories').all();
      expect(store.deleteMemories(['m'])).toBe(1);
      expect(filesWith('kwyjibo')).not.toEqual([]);
      const size = statSync(`${path}-wal`).size;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(statSync(`${path}-wal`).size).toBe(size);
      reader.exec('COMMIT');
      await vi.waitFor(() => expect(filesWith('kwyjibo')).toEqual([]), { timeout: 5000 });
      reader.close();
    }, 15_000);

    it('is removed at the next start when there was no time before', () => {
      const store = openStore();
      store.addMemory(makeMemory({ id: 'm', value: 'zqxkwyjibo' }));
      const reader = new Database(path);
      reader.exec('BEGIN');
      reader.prepare('SELECT * FROM memories').all();
      store.deleteMemories(['m']);
      store.close();
      open.length = 0;
      expect(filesWith('kwyjibo')).not.toEqual([]);
      reader.exec('COMMIT');
      openStore();
      expect(filesWith('kwyjibo')).toEqual([]);
      reader.close();
    });

    it('of an earlier version is removed once, without a new version of the database', () => {
      const store = openStore();
      const add = (id: string, value: string) => store.addMemory(makeMemory({ id, value }));
      add('m', 'zqxkwyjibo');
      add('keep', 'tea');
      add('double', 'coffee');
      store.close();
      open.length = 0;
      // What earlier versions did.
      const db = new Database(path);
      db.exec(`
        INSERT INTO memories_fts (memories_fts, rank) VALUES ('secure-delete', 0);
        DELETE FROM meta WHERE key = 'deleted_remains';
        DELETE FROM memories WHERE id = 'm';
        DELETE FROM memories_fts WHERE id = 'm';
        INSERT INTO name_links VALUES ('user', 'me', 'User', 'Me', 1, '2026-01-01');
        UPDATE memories SET entity_key = 'me', value_key = 'tea';
      `);
      db.close();
      expect(filesWith('kwyjibo')).toEqual(['omnimemory.db']);

      const opened = openStore();
      expect(filesWith('kwyjibo')).toEqual([]);
      expect(opened.searchKeywords('tea', {}, 5).map((m) => m.id)).toEqual(['keep']);
      expect(opened.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
      expect(readdirSync(temp.dir).filter((name) => name.includes('backup'))).toEqual([]);
      // Two current facts that a link had made the same.
      expect(opened.endedMemories()).toMatchObject([{ id: 'double', replacedBy: 'keep' }]);
    });
  });

  describe('correcting a fact', () => {
    const text = (entity: string, relationship: string, value: string) => ({
      entity,
      relationship,
      value,
    });

    it('changes everything it is found by, and nothing else', () => {
      const store = openStore();
      const before = makeMemory({ id: 'm', entity: 'Prya', value: 'coffe', confidence: 0.4 });
      store.addMemory(before);
      store.saveVector('m', 'fake-1', Float32Array.from([1, 0]));
      const result = store.editMemory('m', text('Priya', 'drinks', 'coffee'));
      const after = { ...before, ...text('Priya', 'drinks', 'coffee') };
      expect(result).toEqual({ edited: after });
      expect(store.findMemories({ entity: 'priya', relationship: 'Drinks' })).toEqual([after]);
      expect(store.findMemories({ entity: 'Prya' })).toEqual([]);
      expect(store.factsNaming('coffee')).toHaveLength(1);
      expect(store.searchKeywords('coffee', {}, 5)).toHaveLength(1);
      expect(store.unindexedMemories('fake-1', 5)).toHaveLength(1);
      expect(store.endedMemories()).toEqual([]);
      // The vector of the old text may arrive late.
      store.saveVector('m', 'fake-1', Float32Array.from([1, 0]), before);
      expect(store.countIndexed('fake-1')).toBe(0);
      store.saveVector('m', 'fake-1', Float32Array.from([1, 0]), after);
      expect(store.countIndexed('fake-1')).toBe(1);
    });

    it('may change only the spelling, but not repeat another fact', () => {
      const store = openStore();
      store.addMemory(makeMemory({ id: 'a', value: 'tea' }));
      store.addMemory(makeMemory({ id: 'b', value: 'tee' }));
      expect(store.editMemory('a', text('User', 'prefers', 'Tea'))).toMatchObject({
        edited: { value: 'Tea' },
      });
      expect(store.editMemory('b', text('user', 'prefers', 'tea'))).toMatchObject({
        same: { id: 'a' },
      });
      expect(store.findMemories().map((m) => m.value)).toEqual(['tee', 'Tea']);
    });

    it('is for current facts only', () => {
      const store = openStore();
      store.addMemory(makeMemory({ id: 'old', value: 'coffee' }));
      store.addMemory(makeMemory({ id: 'new', value: 'tea' }), 0, ['old']);
      store.addNote(makeNote('n'));
      for (const id of ['old', 'n-result0', 'unknown']) {
        expect(store.editMemory(id, text('User', 'prefers', 'milk'))).toBeNull();
      }
    });
  });

  describe('outdated facts', () => {
    const city = (id: string, value: string) => makeMemory({ id, relationship: 'lives_in', value });

    it('are kept, but found by no search', () => {
      const store = openStore();
      store.addMemory(city('old', 'Toronto'));
      store.saveVector('old', 'fake-1', Float32Array.from([1, 0]));
      store.addMemory(city('new', 'Berlin'), 0, ['old']);

      expect(store.findMemories().map((m) => m.id)).toEqual(['new']);
      expect(store.searchKeywords('toronto', {}, 5)).toEqual([]);
      expect(store.searchVectors(Float32Array.from([1, 0]), 'fake-1', {}, 5)).toEqual([]);
      expect(store.factsNaming('toronto')).toEqual([]);
      expect(store.unindexedMemories('fake-2', 5).map((m) => m.id)).toEqual(['new']);
      expect(store.endedMemories()).toMatchObject([
        { id: 'old', replacedBy: 'new', endedAt: expect.any(Date) },
      ]);
      expect(store.stats('fake-1')).toMatchObject({ totalMemories: 1, replacedMemories: 1 });
    });

    it('can be saved again as a new fact, for example after moving back', () => {
      const store = openStore();
      store.addMemory(city('a', 'Toronto'));
      store.addMemory(city('b', 'Berlin'), 0, ['a']);
      expect(store.addMemory(city('c', 'Toronto'), 0, ['b']).duplicate).toBe(false);
      expect(store.findMemories().map((m) => m.id)).toEqual(['c']);
      expect(store.endedMemories()).toHaveLength(2);
    });

    it('can be replaced by a fact that is already saved', () => {
      const store = openStore();
      store.addMemory(city('old', 'Toronto'));
      store.addMemory(city('new', 'Berlin'));
      const again = store.addMemory(city('x', 'berlin'), 0, ['old', 'new']);
      expect(again).toMatchObject({ duplicate: true, memory: { id: 'new' } });
      // A fact never replaces itself.
      expect(store.findMemories().map((m) => m.id)).toEqual(['new']);
    });

    it('can be restored, unless the same fact is current', () => {
      const store = openStore();
      store.addMemory(city('old', 'Toronto'));
      store.addMemory(city('new', 'Berlin'), 0, ['old']);
      expect(store.restoreMemory('old')).toMatchObject({ id: 'old', value: 'Toronto' });
      expect(store.restoreMemory('old')?.endedAt).toBeUndefined();
      expect(store.countMemories()).toBe(2);

      store.addMemory(city('new2', 'Vienna'), 0, ['old']);
      store.addMemory(city('again', 'Toronto'));
      expect(store.restoreMemory('old')?.id).toBe('again');
      expect(store.restoreMemory('unknown')).toBeNull();
    });

    it('do not count towards the limit, so a full vault can still be updated', () => {
      const store = openStore();
      store.addMemory(city('old', 'Toronto'), 1);
      expect(store.addMemory(city('new', 'Berlin'), 1, ['old']).duplicate).toBe(false);
      expect(() => store.restoreMemory('old', 1)).toThrow(/Fact limit/);
      expect(() => store.addMemory(city('x', 'Vienna'), 1)).toThrow(/Fact limit/);
    });

    it('stay current when saving the new fact fails', () => {
      const store = openStore();
      store.addMemory(city('old', 'Toronto'));
      store.addMemory(city('other', 'Oslo'));
      expect(() => store.addMemory(city('new', 'Berlin'), 1, ['old'])).toThrow(/Fact limit/);
      expect(store.currentMemories(['old', 'nope'])).toHaveLength(1);
    });
  });

  it('remembers what a waiting fact should replace, and lets the user decide', () => {
    const store = openStore();
    store.addMemory(makeMemory({ id: 'old', value: 'coffee' }));
    const propose = (id: string, replaces: string[]) => {
      const memory = makeMemory({ id, value: 'tea' });
      return store.addProposal({ id, memory, createdAt: memory.timestamp, replaces });
    };
    propose('p1', []);
    expect(propose('p2', ['old'])).toMatchObject({ waiting: { id: 'p1', replaces: ['old'] } });
    expect(propose('p3', [])).toMatchObject({ waiting: { id: 'p1', replaces: ['old'] } });
    expect(store.listProposals()).toHaveLength(1);

    store.approveProposal('p1');
    expect(store.countMemories()).toBe(2);
    // Saved already, but replacing another fact needs approval as well.
    expect(propose('p4', ['old'])).toMatchObject({ waiting: { id: 'p4' } });
    store.approveProposal('p4', 0, ['old']);
    expect(store.findMemories().map((m) => m.id)).toEqual(['p1']);
  });

  it('refuses a database from a newer version without changing it', () => {
    openStore().setMeta('schema_version', '99');
    expect(() => new SqliteStore(path)).toThrow(/newer version/);
    expect(readdirSync(temp.dir).some((name) => name.includes('corrupt'))).toBe(false);
  });

  it('sets a damaged file aside and starts fresh', () => {
    writeFileSync(path, 'this is not a database, just some text that is long enough to be read');
    const store = openStore();
    expect(store.countMemories()).toBe(0);
    const saved = readdirSync(temp.dir).find((name) => name.includes('.corrupt.'));
    expect(readFileSync(join(temp.dir, saved!), 'utf-8')).toContain('this is not a database');
  });

  it('copies a database from the old place once and leaves the original alone', () => {
    const legacy = join(temp.dir, 'legacy.db');
    createOldDatabase(legacy, 2);
    const before = readFileSync(legacy);
    const target = join(temp.dir, 'new', 'omnimemory.db');
    expect(copyLegacyDatabase(legacy, target)).toBe(true);
    const store = openStore(target);
    expect(store.countMemories()).toBe(2);
    store.deleteMemories(['m1']);
    expect(copyLegacyDatabase(legacy, target)).toBe(false);
    expect(store.countMemories()).toBe(1);
    expect(readFileSync(legacy).equals(before)).toBe(true);
  });

  it('does nothing when there is no old database', () => {
    expect(copyLegacyDatabase(join(temp.dir, 'missing.db'), path)).toBe(false);
    expect(existsSync(path)).toBe(false);
  });

  it('keeps every write when several processes start and write at the same time', async () => {
    const writer = fileURLToPath(new URL('../testing/writer.ts', import.meta.url));
    createOldDatabase(path, 2);
    const names = ['a', 'b', 'c'];
    await Promise.all(
      names.map((name) => run(process.execPath, ['--import', 'tsx', writer, path, name, '200']))
    );
    const store = openStore();
    expect(store.countMemories()).toBe(2 + names.length * 200);
    for (const name of names) expect(store.findMemories({ entity: name })).toHaveLength(200);
  }, 60_000);
});
