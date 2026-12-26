import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqliteStore } from '../persistence/sqlite-store.js';
import { FakeEmbedder, makeTempDir } from '../testing/helpers.js';
import {
  INCOGNITO_NOTICE,
  InvalidInputError,
  NOTHING_FITS_NOTICE,
  ONLY_DOCUMENTS_NOTICE,
  Vault,
  WEAK_NOTICE,
} from './vault.js';

describe('Vault', () => {
  let temp: ReturnType<typeof makeTempDir>;
  let embedder: FakeEmbedder;
  let vault: Vault;
  let vaults: Vault[];

  function openVault(withEmbedder: FakeEmbedder | undefined = embedder, factLimit = 0): Vault {
    const opened = new Vault(new SqliteStore(join(temp.dir, 'test.db')), withEmbedder, {
      factLimit,
    });
    vaults.push(opened);
    return opened;
  }

  function add(target: Vault, ...facts: Array<[string, string, string]>): void {
    for (const [entity, relationship, value] of facts)
      target.remember({ entity, relationship, value });
  }

  beforeEach(() => {
    temp = makeTempDir();
    vaults = [];
    embedder = new FakeEmbedder();
    vault = openVault();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await Promise.all(vaults.map((opened) => opened.close()));
    temp.remove();
    vi.restoreAllMocks();
  });

  it('finds a fact by meaning, without a shared word', async () => {
    add(vault, ['User', 'drives', 'a red Mazda'], ['User', 'lives_in', 'Toronto']);
    const { memories, notice } = await vault.query({ semantic: 'which city is home' });
    expect(memories[0].value).toBe('Toronto');
    expect(notice).toBeUndefined();
  });

  it('puts the fact with the exact code first', async () => {
    add(vault, ['Server web-02', 'has', 'the Atlas database'], ['Server web-03', 'has', 'a fault']);
    const { memories } = await vault.query({ semantic: 'database on web-03' });
    expect(memories.map((m) => m.entity)).toEqual(['Server web-03', 'Server web-02']);
  });

  describe('when no fact fits the question', () => {
    beforeEach(() =>
      add(
        vault,
        ['User', 'works_on', 'Atlas'],
        ['Atlas', 'stores data in', 'PostgreSQL'],
        ['Invoice INV-2041', 'status', 'unpaid']
      )
    );

    it('returns nothing and says so', async () => {
      const result = await vault.query({ semantic: 'which car' });
      expect(result).toEqual({
        memories: [],
        connected: [],
        passages: [],
        notice: NOTHING_FITS_NOTICE,
      });
    });

    it('marks facts that fit only weakly, and does not follow their links', async () => {
      const { memories, connected, notice } = await vault.query({ semantic: 'job', limit: 1 });
      expect(memories.map((m) => m.value)).toEqual(['Atlas']);
      expect(connected).toEqual([]);
      expect(notice).toBe(WEAK_NOTICE);
      const clear = await vault.query({ semantic: 'job at Atlas', limit: 1 });
      expect(clear.notice).toBeUndefined();
      expect(clear.connected).toHaveLength(1);
    });

    it('still returns a fact with the exact code', async () => {
      const { memories, notice } = await vault.query({ semantic: 'which car is on INV-2041' });
      expect(memories.map((m) => m.value)).toEqual(['unpaid']);
      expect(notice).toBeUndefined();
    });

    it('still returns facts about the entity that was asked for, but marked', async () => {
      const { memories, notice } = await vault.query({ semantic: 'which car', entity: 'user' });
      expect(memories.map((m) => m.value)).toEqual(['Atlas']);
      expect(notice).toBe(WEAK_NOTICE);
      const none = await vault.query({ semantic: 'which car', entity: 'Nobody' });
      expect(none).toMatchObject({ memories: [], notice: NOTHING_FITS_NOTICE });
    });
  });

  it('narrows a search with filters', async () => {
    add(vault, ['User', 'drinks', 'coffee'], ['Priya', 'drinks', 'tea']);
    const { memories } = await vault.query({ semantic: 'drinks', entity: 'priya' });
    expect(memories.map((m) => m.value)).toEqual(['tea']);
  });

  it('lists the newest facts when nothing is searched for', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const value of ['one', 'two', 'three']) {
      vi.advanceTimersByTime(1000);
      add(vault, ['User', 'noted', value]);
    }
    vi.useRealTimers();
    const { memories } = await vault.query({ limit: 2 });
    expect(memories.map((m) => m.value)).toEqual(['three', 'two']);
  });

  it.each([
    [0, 1],
    [-5, 1],
    [Number.NaN, 10],
    [1000, 50],
  ])('turns a limit of %s into %s results', async (limit, expected) => {
    for (let i = 0; i < 60; i++) add(vault, ['User', 'noted', `item ${i}`]);
    expect((await vault.query({ limit })).memories).toHaveLength(expected);
  });

  it('returns facts linked to a result, for questions that need two facts', async () => {
    add(
      vault,
      ['User', 'works_on', 'Project Atlas'],
      ['project_atlas', 'stores data in', 'PostgreSQL'],
      ['User', 'drives', 'a red Mazda']
    );
    const { memories, connected } = await vault.query({ semantic: 'job at Atlas', limit: 1 });
    expect(memories.map((m) => m.value)).toEqual(['Project Atlas']);
    expect(connected).toMatchObject([{ value: 'PostgreSQL', via: 'Project Atlas' }]);
  });

  it('says so and searches by keyword while the model is not ready', async () => {
    embedder.problem = 'The search model is being downloaded (12%, happens once).';
    add(vault, ['User', 'drives', 'a red Mazda'], ['User', 'lives_in', 'Toronto']);
    const { memories, notice } = await vault.query({ semantic: 'what about the Mazda' });
    expect(memories.map((m) => m.value)).toEqual(['a red Mazda']);
    expect(notice).toMatch(/downloaded \(12%.*keyword only/);
  });

  it('says so and searches by keyword when the model fails', async () => {
    add(vault, ['User', 'drives', 'a red Mazda']);
    embedder.failEmbedding = true;
    const { memories, notice } = await vault.query({ semantic: 'Mazda' });
    expect(memories).toHaveLength(1);
    expect(notice).toMatch(/model broke.*keyword only/);
  });

  it('includes facts that are not indexed yet, and says the index is incomplete', async () => {
    add(vault, ['User', 'drives', 'a red Mazda']);
    await vault.indexPending();
    embedder.holdBack = 'Zebra';
    add(vault, ['User', 'owns', 'a Zebra car']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = vault.query({ semantic: 'zebra car' });
    await vi.advanceTimersByTimeAsync(6000);
    vi.useRealTimers();
    const { memories, notice } = await pending;
    expect(memories.map((m) => m.value).sort()).toEqual(['a Zebra car', 'a red Mazda']);
    expect(notice).toMatch(/1 of 2 facts/);
  });

  it('works without a model, by keyword and without a warning', async () => {
    const plain = new Vault(new SqliteStore(join(temp.dir, 'plain.db')));
    vaults.push(plain);
    add(plain, ['User', 'drives', 'a red Mazda']);
    const result = await plain.query({ semantic: 'mazda' });
    expect(result.memories).toHaveLength(1);
    expect(result.notice).toBeUndefined();
  });

  it('makes new vectors for all facts after a model change', async () => {
    add(vault, ['User', 'drives', 'a red Mazda'], ['User', 'lives_in', 'Toronto']);
    await vault.indexPending();
    const newer = new FakeEmbedder();
    newer.model = 'fake-2';
    const second = openVault(newer);
    expect(second.getStats().indexedMemories).toBe(0);
    await second.indexPending();
    expect(newer.embedded).toHaveLength(2);
    expect(second.getStats().indexedMemories).toBe(2);
  });

  it('finds a corrected fact by its new text, also when it was just being indexed', async () => {
    add(vault, ['User', 'drives', 'a red Mazda']);
    const [fact] = vault.getMemories();
    // The model is still working on the old text when the user corrects it.
    const waiting: Array<() => void> = [];
    const slow = embedder.embedFact.bind(embedder);
    embedder.embedFact = async (text) => {
      const vector = await slow(text);
      if (text.includes('Mazda')) await new Promise<void>((resolve) => waiting.push(resolve));
      return vector;
    };
    const second = openVault();
    const indexing = second.indexPending();
    await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    const [id, relationship] = [fact.id, 'drinks'];
    expect(vault.edit(id, { entity: 'User', relationship, value: ' coffee ' })?.value).toBe(
      'coffee'
    );
    await vault.indexPending();
    for (const finish of waiting) finish();
    await indexing;
    expect((await vault.query({ semantic: 'coffee' })).memories.map((m) => m.value)).toEqual([
      'coffee',
    ]);
    expect((await vault.query({ semantic: 'car' })).memories).toEqual([]);
    expect(vault.getHistory()).toEqual([]);
  });

  it('refuses to correct a fact into nothing or into another fact', () => {
    add(vault, ['User', 'drinks', 'tea'], ['User', 'drinks', 'coffee']);
    const [coffee] = vault.getMemories();
    const change = (value: string) => () =>
      vault.edit(coffee.id, { entity: 'User', relationship: 'drinks', value });
    expect(change(' ')).toThrow('value is required');
    expect(change('Tea')).toThrow('already saved: "User drinks tea"');
    expect(change('Tea')).toThrow(InvalidInputError);
  });

  it('reminds of a backup when there is none, or an old one', () => {
    expect(vault.getBackupStatus()).toEqual({ lastExport: null, due: false });
    add(vault, ['User', 'drinks', 'tea']);
    expect(vault.getBackupStatus().due).toBe(true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-01') });
    vault.markExported();
    const lastExport = new Date('2026-03-01');
    vi.setSystemTime(new Date('2026-03-31'));
    expect(vault.getBackupStatus()).toEqual({ lastExport, due: false });
    vi.setSystemTime(new Date('2026-04-01'));
    expect(vault.getBackupStatus()).toEqual({ lastExport, due: true });
    vi.useRealTimers();
  });

  it('sees changes made by another process at once', async () => {
    const other = openVault(new FakeEmbedder());
    add(other, ['User', 'drives', 'a red Mazda']);
    expect((await vault.query({ semantic: 'car' })).memories).toHaveLength(1);
    other.forget(vault.getMemories().map((m) => m.id));
    expect((await vault.query({ semantic: 'car' })).memories).toHaveLength(0);
  });

  describe('replacing facts', () => {
    it('names older facts that a new one might replace, closest first', async () => {
      add(vault, ['User', 'lives_in', 'Toronto'], ['User', 'drinks', 'coffee']);
      add(vault, ['Priya', 'lives_in', 'Toronto']);
      const { memory } = vault.remember({
        entity: 'User',
        relationship: 'new home',
        value: 'Berlin',
      });
      expect((await vault.similarFacts(memory)).map((m) => m.value)).toEqual(['Toronto']);
    });

    it('compares the relationship instead while the model is not ready', async () => {
      embedder.problem = 'downloading';
      add(vault, ['User', 'lives_in', 'Toronto'], ['User', 'drinks', 'coffee']);
      const { memory } = vault.remember({
        entity: 'User',
        relationship: 'Lives in',
        value: 'Berlin',
      });
      expect((await vault.similarFacts(memory)).map((m) => m.value)).toEqual(['Toronto']);
    });

    it('does not fail to save when the comparison fails', async () => {
      const { memory } = vault.remember({ entity: 'User', relationship: 'likes', value: 'jazz' });
      await vault.indexPending();
      embedder.failEmbedding = true;
      expect(await vault.similarFacts(memory)).toEqual([]);
    });

    it('recalls only the new fact, everywhere', async () => {
      add(vault, ['User', 'lives_in', 'Toronto']);
      const [old] = vault.getMemories();
      vault.remember({ entity: 'User', relationship: 'lives_in', value: 'Berlin' }, [old.id]);
      const { memories } = await vault.query({ semantic: 'which city is home' });
      expect(memories.map((m) => m.value)).toEqual(['Berlin']);
      expect(vault.getContextForModel('claude')).not.toContain('Toronto');
      expect(vault.related('User', 1).facts).toHaveLength(1);
      expect(vault.getHistory().map((m) => m.value)).toEqual(['Toronto']);

      vault.restore(old.id);
      expect((await vault.query({ semantic: 'city' })).memories).toHaveLength(2);
    });

    it('refuses to replace facts that do not exist or are outdated already', () => {
      add(vault, ['User', 'lives_in', 'Toronto']);
      const [old] = vault.getMemories();
      const berlin = { entity: 'User', relationship: 'lives_in', value: 'Berlin' };
      expect(() => vault.remember(berlin, ['made-up'])).toThrow(/no current fact.*made-up/);
      expect(vault.getStats().totalMemories).toBe(1);
      vault.remember(berlin, [old.id]);
      expect(() => vault.propose({ ...berlin, value: 'Oslo' }, [old.id])).toThrow(
        InvalidInputError
      );
    });

    it('shows waiting facts with the choice of the AI first', async () => {
      add(vault, ['User', 'lives_in', 'Toronto'], ['User', 'home', 'by the lake']);
      add(vault, ['User', 'drinks', 'coffee']);
      const coffee = vault.getMemories({ relationship: 'drinks' })[0];
      vault.propose({ entity: 'User', relationship: 'home city', value: 'Berlin' }, [coffee.id]);
      const [review] = await vault.getProposalsToReview();
      expect(review.similar.map((m) => [m.value, m.suggested])).toEqual([
        ['coffee', true],
        ['Toronto', false],
        ['by the lake', false],
      ]);

      // Opening the page again does not need the model.
      const calls = embedder.embedded.length;
      await vault.getProposalsToReview();
      expect(embedder.embedded).toHaveLength(calls);
    });
  });

  describe('work notes', () => {
    const work = {
      title: 'Choose a database',
      project: 'Atlas',
      result: 'Atlas now stores everything in SQLite',
      decisions: [{ what: 'No server', why: 'one person uses it' }],
      open: ['Write the export'],
      files: [{ path: 'docs/db.md', about: 'comparison' }],
    };

    it('are recalled part by part, with the note they belong to', async () => {
      const { note } = vault.saveNote(work);
      const { memories } = await vault.query({ semantic: 'export', entity: 'atlas' });
      const open = memories.find((m) => m.note?.part === 'open');
      expect(open).toMatchObject({
        entity: 'Atlas',
        relationship: 'still to do',
        value: 'Write the export',
        note: { id: note.id, title: 'Choose a database' },
      });
      expect(vault.readNote(note.id).note?.parts.map((p) => p.value)).toEqual([
        'Atlas now stores everything in SQLite',
        'No server (why: one person uses it)',
        'Write the export',
        'docs/db.md (comparison)',
      ]);
    });

    it('are stored once', () => {
      const first = vault.saveNote(work);
      expect(vault.saveNote(work)).toEqual({ note: first.note, duplicate: true });
      expect(vault.proposeNote(work)).toEqual({ saved: first.note });
      expect(vault.getNotes()).toHaveLength(1);
    });

    it('use the title when there is no project', () => {
      const { note } = vault.saveNote({ title: 'Tax return', result: 'Sent' });
      expect(note.parts).toMatchObject([{ entity: 'Tax return', value: 'Sent' }]);
    });

    it('can finish open items of earlier notes, also when sent again', () => {
      vault.saveNote(work);
      const [item] = vault.openItems('Atlas');
      const second = { title: 'Export', project: 'atlas', result: 'Export works' };
      vault.saveNote(second);
      expect(vault.saveNote({ ...second, done: [item.id] }).duplicate).toBe(true);
      expect(vault.openItems('Atlas')).toEqual([]);
      expect(() => vault.saveNote({ ...second, done: [item.id] })).toThrow(/no open item/);
      expect(vault.restore(item.id)?.value).toBe('Write the export');
      expect(vault.finishItem(item.id)).toBe(true);
      expect(vault.finishItem(item.id)).toBe(false);
      expect(vault.finishItem(vault.getNotes()[0].parts[0].id)).toBe(false);
    });

    it('let the user decide which items are finished', () => {
      vault.saveNote({ ...work, open: ['one', 'two'] });
      const [two, one] = vault.openItems('Atlas');
      const next = { title: 'Next', result: 'Both done', done: [one.id, two.id] };
      vault.proposeNote(next);
      const [review] = vault.getNotesToReview();
      expect(review.done.map((m) => m.value)).toEqual(['one', 'two']);
      vault.finishItem(two.id);
      vault.approveNote(review.id, [two.id]);
      expect(vault.openItems('Atlas').map((m) => m.value)).toEqual(['one']);
    });

    it('are refused when unusable', () => {
      const save = (change: object) => () => vault.saveNote({ ...work, ...change });
      expect(save({ result: '' })).toThrow('result is required');
      expect(save({ result: 'x'.repeat(1001) })).toThrow('result is too long');
      expect(save({ files: 'a.txt' })).toThrow('files must be a list');
      expect(save({ open: Array(21).fill('x') })).toThrow('open has too many items');
      expect(save({ decisions: [{ why: 'x' }] })).toThrow('decisions.what is required');
      expect(save({ done: ['nope'] })).toThrow(InvalidInputError);
      expect(vault.getNotes()).toEqual([]);
    });

    it('appear in the context as a short list, not as facts', () => {
      expect(vault.getContextForModel('claude')).toBe('');
      const { note } = vault.saveNote(work);
      add(vault, ['User', 'drinks', 'coffee']);
      const context = vault.getContextForModel('claude');
      expect(context).toContain('coffee');
      expect(context).toContain(
        `Choose a database (project: Atlas, open items: 1, id: ${note.id})`
      );
      expect(context).not.toContain('No server');
    });

    it('do not cut a busy project off from its linked facts', async () => {
      add(vault, ['User', 'works_on', 'Atlas'], ['Atlas', 'stores data in', 'PostgreSQL']);
      for (let i = 0; i < 10; i++) vault.saveNote({ ...work, title: `Note ${i}` });
      const { connected } = await vault.query({
        semantic: 'job at Atlas',
        relationship: 'works_on',
      });
      expect(connected.map((m) => m.value)).toEqual(['PostgreSQL']);
    });
  });

  it('asks about names that look alike, once', () => {
    add(vault, ['Atlas', 'deadline', '15 March'], ['User', 'works_on', 'Project Atlas']);
    add(vault, ['Priya', 'lives_in', 'Berlin'], ['Priya Sharma', 'drinks', 'tea']);
    expect(vault.suggestSameNames()).toEqual([
      {
        name: 'Atlas',
        target: 'Project Atlas',
        nameExample: 'Atlas deadline 15 March',
        targetExample: 'User works on Project Atlas',
      },
      expect.objectContaining({ name: 'Priya', target: 'Priya Sharma' }),
    ]);
    vault.decideNames('Atlas', 'Project Atlas', true);
    vault.decideNames('Priya', 'Priya Sharma', false);
    expect(vault.suggestSameNames()).toEqual([]);
    expect(vault.related('User', 2).facts.map((f) => f.value)).toContain('15 March');
    expect(vault.related('Priya', 1).facts).toHaveLength(1);
    vault.undoNames('Atlas', 'Project Atlas');
    expect(vault.suggestSameNames()).toHaveLength(1);
    expect(vault.related('User', 2).facts.map((f) => f.value)).not.toContain('15 March');
  });

  it('shares nothing in incognito mode, in every process', async () => {
    add(vault, ['User', 'drives', 'a red Mazda']);
    const other = openVault(new FakeEmbedder());
    other.setIncognito(true);
    expect(await vault.query({ semantic: 'car' })).toMatchObject({
      memories: [],
      notice: expect.stringContaining('Incognito'),
    });
    expect(vault.related('User', 1)).toMatchObject({ facts: [], notice: expect.any(String) });
    expect(vault.getContextForModel('claude')).not.toContain('Mazda');
    expect(await vault.similarFacts(vault.getMemories()[0])).toEqual([]);
    const { note } = vault.saveNote({ title: 'Secret', result: 'x', open: ['y'] });
    expect(vault.readNote(note.id)).toMatchObject({ note: null, notice: expect.any(String) });
    expect(vault.openItems('Secret')).toEqual([]);
    other.setIncognito(false);
    expect((await vault.query({ semantic: 'car' })).memories[0].value).toBe('a red Mazda');
  });

  it('rejects unusable input with a clear message', () => {
    expect(() => vault.remember({ entity: ' ', relationship: 'likes', value: 'tea' })).toThrow(
      new InvalidInputError('entity is required')
    );
    expect(() => vault.propose({ entity: 'User', relationship: 'likes' } as never)).toThrow(
      'value is required'
    );
    expect(
      vault.remember({ entity: 'U', relationship: 'r', value: 'v', confidence: 7 }).memory
        .confidence
    ).toBe(1);
  });

  it('formats context for known and unknown models', () => {
    add(vault, ['User', 'prefers', 'brief answers']);
    for (const model of ['claude', 'claude-opus-9', 'gpt-7', 'something-else']) {
      expect(vault.getContextForModel(model)).toContain('brief answers');
    }
  });

  it('says how many facts the context leaves out', () => {
    for (let i = 0; i < 60; i++) add(vault, ['User', 'noted', `item ${i}`]);
    expect(vault.getContextForModel('claude')).toContain('50 of 60 facts');
  });

  it('takes back what was just saved, with what it replaced', async () => {
    const old = vault.remember({
      entity: 'User',
      relationship: 'lives_in',
      value: 'Toronto',
    }).memory;
    const city = { entity: 'User', relationship: 'lives_in', value: 'Berlin' };
    const { memory } = vault.remember(city, [old.id]);
    expect(vault.undo(memory.id)).toBe(true);
    expect(vault.getMemories()).toMatchObject([{ id: old.id }]);
    expect(vault.getHistory()).toEqual([]);

    const { note } = vault.saveNote({ title: 'Move', result: 'Done', open: ['Unpack'] });
    expect(vault.describe(note.id)).toEqual({ id: note.id, kind: 'note', text: 'Move' });
    expect(vault.undo(note.id)).toBe(true);
    expect(vault.getNotes()).toEqual([]);
    expect(vault.undo(note.id)).toBe(false);
  });

  it('deletes facts, notes and documents together once the user confirms', async () => {
    const fact = vault.remember({ entity: 'User', relationship: 'likes', value: 'tea' }).memory;
    const { note } = vault.saveNote({ title: 'Move', result: 'Done' });
    const saved = await vault.saveDocument({ title: 'Plan', about: 'x', text: 'y' }, false);
    const ids = [fact.id, note.id, 'saved' in saved ? saved.saved.id : ''];
    const { id } = vault.proposeDeletion(ids);
    expect(vault.proposeDeletion([...ids].reverse()).id).toBe(id);
    expect(vault.getDeletionsToReview()[0].items.map((item) => item.kind)).toEqual([
      'fact',
      'note',
      'document',
    ]);
    expect(vault.approveDeletion(id)).toBe(3);
    expect(vault.approveDeletion(id)).toBeNull();
    expect(vault.getStats()).toMatchObject({ totalMemories: 0, workNotes: 0, documents: 0 });
    // The user deleted it in the dashboard in the meantime.
    const other = vault.remember({ entity: 'User', relationship: 'likes', value: 'jazz' }).memory;
    vault.proposeDeletion([other.id]);
    vault.forget([other.id]);
    expect(vault.getStats().pendingProposals).toBe(0);
    expect(() => vault.proposeDeletion([fact.id])).toThrow('Nothing is saved');
    expect(() => vault.proposeDeletion([])).toThrow('required');
  });

  describe('documents', () => {
    const study = {
      title: 'Study',
      project: 'Atlas',
      about: 'A study',
      text: 'It stores everything in PostgreSQL',
      complete: true,
    };

    it('are found by meaning, together with facts or alone', async () => {
      await vault.saveDocument(study, false);
      await vault.indexDocuments();
      const alone = await vault.query({ semantic: 'which database' });
      expect(alone).toMatchObject({
        memories: [],
        passages: [{ text: study.text, document: { title: 'Study', kind: 'copy' } }],
        notice: ONLY_DOCUMENTS_NOTICE,
      });
      add(vault, ['Team', 'uses', 'a database']);
      const both = await vault.query({ semantic: 'which database' });
      expect(both.memories).toHaveLength(1);
      expect(both.passages).toHaveLength(1);
      expect(both.notice).toBeUndefined();

      expect((await vault.query({ semantic: 'what car' })).passages).toEqual([]);
      const about = async (filter: object) =>
        (await vault.query({ semantic: 'which database', ...filter })).passages.length;
      expect(await about({ entity: 'atlas' })).toBe(1);
      expect(await about({ entity: 'Orion' })).toBe(0);
      expect(await about({ relationship: 'uses' })).toBe(0);
    });

    it('do not hold up questions while they are indexed, and are found by keyword', async () => {
      embedder.holdBack = 'PostgreSQL';
      await vault.saveDocument(study, false);
      add(vault, ['User', 'lives_in', 'Toronto']);
      const start = Date.now();
      const { memories, passages, notice } = await vault.query({ semantic: 'home of PostgreSQL' });
      expect(Date.now() - start).toBeLessThan(2000);
      expect(memories).toHaveLength(1);
      expect(passages).toHaveLength(1);
      expect(notice).toContain('still being indexed');
    });

    it('are found by keyword without the model', async () => {
      const plain = openVault(undefined);
      await plain.saveDocument(study, false);
      expect((await plain.query({ semantic: 'postgresql' })).passages).toHaveLength(1);
    });

    it('from a path always wait for the user, whatever the settings', async () => {
      const path = join(temp.dir, 'My_plan.md');
      writeFileSync(path, '# Goal\n\nTwo clinics');
      const result = await vault.saveDocument({ about: 'The plan', path }, false);
      expect(result).toMatchObject({
        waiting: {
          document: { title: 'My plan', kind: 'original' },
          text: '# Goal\n\nTwo clinics',
        },
      });
      expect(vault.getDocuments()).toEqual([]);
      const [waiting] = vault.getDocumentsToReview();
      expect('notice' in vault.readDocument(waiting.id)).toBe(true);
      expect(vault.getDocumentText(waiting.id)).toContain('Two clinics');
      vault.approveDocument(waiting.id);
      expect(vault.readDocument(waiting.id)).toMatchObject({ text: '# Goal\n\nTwo clinics' });
      expect(await vault.saveDocument({ about: 'Again', path }, false)).toMatchObject({
        duplicate: true,
      });
    });

    it('never replace a saved one without the user', async () => {
      await vault.saveDocument(study, false);
      expect(await vault.saveDocument(study, false)).toMatchObject({ duplicate: true });
      // Fewer details than what is saved already add nothing.
      expect(await vault.saveDocument({ ...study, complete: false }, false)).toMatchObject({
        duplicate: true,
      });
      const changed = await vault.saveDocument({ ...study, text: 'Now SQLite' }, false);
      expect(changed).toMatchObject({ waiting: { document: { title: 'Study' } } });
      expect(vault.getDocumentsToReview()).toMatchObject([{ older: [{ title: 'Study' }] }]);
      expect(vault.getDocuments()).toHaveLength(1);
    });

    it('are not shared in incognito mode', async () => {
      const result = await vault.saveDocument(study, false);
      vault.setIncognito(true);
      expect((await vault.query({ semantic: 'which database' })).passages).toEqual([]);
      expect(vault.documentsOf('Atlas')).toEqual([]);
      expect(vault.readDocument('saved' in result ? result.saved.id : '')).toEqual({
        notice: INCOGNITO_NOTICE,
      });
    });

    it('need something to save, and a sensible size', async () => {
      const save = (change: object) => vault.saveDocument({ ...study, ...change }, false);
      await expect(save({ text: '  ' })).rejects.toThrow('required');
      await expect(save({ about: '' })).rejects.toThrow('about is required');
      await expect(save({ title: '' })).rejects.toThrow('title is required');
      await expect(save({ path: '/a.md' })).rejects.toThrow('not both');
      await expect(save({ text: 'x '.repeat(500_001) })).rejects.toThrow('key points');
      expect(vault.getStats()).toMatchObject({ documents: 0, pendingProposals: 0 });
    });
  });
});
