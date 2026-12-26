import { existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir } from '../testing/helpers.js';
import { deleteOldCopy, findOldCopies } from './old-copies.js';

describe('old copies of the database', () => {
  let temp: ReturnType<typeof makeTempDir>;
  let db: string;

  const write = (name: string, day = '2026-01-01') => {
    writeFileSync(join(temp.dir, name), 'x'.repeat(10));
    utimesSync(join(temp.dir, name), new Date(day), new Date(day));
  };
  const names = () => findOldCopies(db).map((copy) => copy.path.slice(temp.dir.length + 1));

  beforeEach(() => {
    temp = makeTempDir();
    db = join(temp.dir, 'omnimemory.db');
  });

  afterEach(() => temp.remove());

  it('are the files kept by upgrades and repairs, newest first, and nothing else', () => {
    for (const other of ['', '-wal', '-shm', '.backup', '.my-notes'])
      write(`omnimemory.db${other}`);
    write('.env');
    write('omnimemory.db.backup-v2', '2026-01-02');
    write('omnimemory.db.corrupt.1767312000000', '2026-01-04');
    write('omnimemory.db.corrupt.1767312000000-wal');
    write('omnimemory.db.backup-v5.partial-77', '2026-01-03');
    expect(names()).toEqual([
      'omnimemory.db.corrupt.1767312000000',
      'omnimemory.db.backup-v5.partial-77',
      'omnimemory.db.backup-v2',
    ]);
    expect(findOldCopies(db)[0]).toMatchObject({ bytes: 20, saved: new Date('2026-01-04') });
  });

  it('include the database of version 1.0.0, unless it is the one in use', () => {
    write('omnimemory.db');
    write('legacy.db');
    const legacy = join(temp.dir, 'legacy.db');
    expect(findOldCopies(db, legacy).map((copy) => copy.path)).toEqual([legacy]);
    expect(findOldCopies(db, db)).toEqual([]);
    expect(findOldCopies(join(temp.dir, 'missing', 'x.db'), join(temp.dir, 'no.db'))).toEqual([]);
    expect(deleteOldCopy(legacy, db)).toBe(false);
    expect(deleteOldCopy(legacy, db, legacy)).toBe(true);
  });

  it('are deleted with the files that belong to them', () => {
    write('omnimemory.db');
    write('omnimemory.db.corrupt.1');
    write('omnimemory.db.corrupt.1-wal');
    write('omnimemory.db.corrupt.11');
    expect(deleteOldCopy(db, db)).toBe(false);
    expect(deleteOldCopy(`${db}.corrupt.1/../omnimemory.db`, db)).toBe(false);
    expect(existsSync(db)).toBe(true);
    expect(deleteOldCopy(`${db}.corrupt.1`, db)).toBe(true);
    expect(readdirSync(temp.dir).sort()).toEqual(['omnimemory.db', 'omnimemory.db.corrupt.11']);
  });
});
