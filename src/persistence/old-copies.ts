/**
 * Files that OmniMemory put aside: the database before an upgrade, or a damaged one. They still
 * have facts that were deleted later, so the user can see and delete them. Never automatically,
 * because such a file may be the only way back.
 */

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { OldCopy } from '../core/types.js';

/** SQLite keeps recent changes in extra files next to the database. */
const PARTS = ['', '-wal', '-shm', '-journal'];
/** The last two are left behind when a copy or an export is interrupted. */
const COPY_NAME = /^\.(backup-v\d+|corrupt\.\d+|export-\d+)(\.partial-\d+)?$/;

/** `legacyPath` is the database of version 1.0.0 in the program folder. */
export function findOldCopies(dbPath: string, legacyPath?: string): OldCopy[] {
  const folder = dirname(dbPath);
  const prefix = basename(dbPath);
  const paths = existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => name.startsWith(prefix) && COPY_NAME.test(name.slice(prefix.length)))
        .map((name) => join(folder, name))
    : [];
  if (legacyPath && legacyPath !== dbPath && existsSync(legacyPath)) paths.push(legacyPath);
  return paths
    .map((path) => {
      const parts = PARTS.map((part) => statSync(path + part, { throwIfNoEntry: false }));
      const bytes = parts.reduce((sum, part) => sum + (part?.size ?? 0), 0);
      return { path, bytes, saved: parts[0]?.mtime ?? new Date(0) };
    })
    .sort((a, b) => b.saved.getTime() - a.saved.getTime());
}

/** Only deletes files that findOldCopies() lists. Returns false for any other path. */
export function deleteOldCopy(path: string, dbPath: string, legacyPath?: string): boolean {
  if (!findOldCopies(dbPath, legacyPath).some((copy) => copy.path === path)) return false;
  // The main file last: as long as it is there, the copy is listed and can be deleted again.
  for (const part of [...PARTS].reverse()) rmSync(path + part, { force: true });
  return true;
}
