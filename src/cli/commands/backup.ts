/**
 * omnimemory export / import — Save all memories in a password-protected file, and restore them.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig } from '../../config/config.js';
import { openVault } from '../../core/open-vault.js';
import { MIN_PASSWORD_LENGTH } from '../../persistence/backup.js';
import { createPasswordPrompt } from '../prompt.js';

/** npm changes the folder before it starts us, and keeps the user's own in INIT_CWD. */
function resolvePath(path: string): string {
  // Not every shell on Windows knows "~".
  const expanded = path.replace(/^~(?=[\\/]|$)/, () => homedir());
  return resolve(process.env.INIT_CWD ?? process.cwd(), expanded);
}

function defaultPath(): string {
  const date = new Date().toISOString().slice(0, 10);
  return join(homedir(), `omnimemory-${date}.backup`);
}

export async function runExport(path?: string): Promise<void> {
  const target = path ? resolvePath(path) : defaultPath();
  if (existsSync(target)) throw new Error(`${target} already exists. Choose another name.`);

  const prompt = createPasswordPrompt();
  let password: string;
  try {
    console.log('Without this password the backup cannot be opened. There is no way to reset it.');
    password = await prompt.ask(`Password (at least ${MIN_PASSWORD_LENGTH} characters): `);
    if ((await prompt.ask('Repeat the password: ')) !== password) {
      throw new Error('The passwords are different. Nothing was saved.');
    }
  } finally {
    prompt.close();
  }

  const vault = openVault(loadConfig());
  try {
    const file = vault.exportBackup(password);
    // "wx" fails if the file appeared in the meantime.
    writeFileSync(target, file, { flag: 'wx', mode: 0o600 });
    vault.markExported();
    const { totalMemories, workNotes, documents } = vault.getStats();
    console.log(
      `Saved ${totalMemories} facts, ${workNotes} work notes and ${documents} documents to ${target}`
    );
  } finally {
    await vault.close();
  }
}

export async function runImport(path?: string): Promise<void> {
  if (!path) throw new Error('Which file? Use: omnimemory import <file>');
  const file = readFileSync(resolvePath(path));

  const prompt = createPasswordPrompt();
  let password: string;
  try {
    password = await prompt.ask('Password of the backup: ');
  } finally {
    prompt.close();
  }

  const vault = openVault(loadConfig());
  try {
    const { facts, notes, documents } = vault.importBackup(file, password);
    console.log(
      `Added ${facts} facts, ${notes} work notes and ${documents} documents. Everything else was here already.`
    );
  } finally {
    await vault.close();
  }
}
