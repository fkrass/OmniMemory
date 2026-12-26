/**
 * Safe copies of a SQLite database, including changes not yet written to its main file.
 */

import { existsSync, linkSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

/**
 * Copy an open database to `target`. Never replaces an existing file.
 * Returns whether this call created the copy.
 */
export function copyDatabase(db: Database.Database, target: string): boolean {
  if (existsSync(target)) return false;
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  const partial = `${target}.partial-${process.pid}`;
  rmSync(partial, { force: true });
  try {
    db.prepare(`VACUUM INTO ?`).run(partial);
    // Unlike a rename, a link fails if another process finished first.
    linkSync(partial, target);
    return true;
  } catch (err) {
    if (existsSync(target)) return false;
    throw err;
  } finally {
    rmSync(partial, { force: true });
  }
}

/**
 * Earlier versions kept the database inside the program folder, where an update could delete it.
 * Copy it to the new place on first start. The old file is left as it is.
 */
export function copyLegacyDatabase(legacyPath: string, target: string): boolean {
  if (existsSync(target) || !existsSync(legacyPath)) return false;
  const legacy = new Database(legacyPath, { readonly: true });
  try {
    return copyDatabase(legacy, target);
  } finally {
    legacy.close();
  }
}
