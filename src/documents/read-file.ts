/**
 * Reads a document from the user's computer.
 *
 * The path comes from an assistant, which may have been misled by a website or another document. So
 * only documents can be read, no files that hold keys or passwords, and nothing of the content goes
 * back to the assistant before the user has approved it (see vault.ts).
 */

import { fork } from 'node:child_process';
import { open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExtractReply, ExtractRequest } from './extract-process.js';
import { FILE_TYPES, UnreadableFileError } from './extract.js';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_MEMORY_MB = 1024;
const TIMEOUT_MS = 60_000;

const PRIVATE_FOLDERS = new Set([
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  '.password-store',
  '.omnimemory',
  'keychains',
]);
const PRIVATE_NAME = /passw|kennwort|credential|secret|recovery.?(code|key)|seed.?phrase|密码/i;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY/;
/** A column of passwords, as in the lists that browsers export. See tableText(). */
const PASSWORD_COLUMN = /(?:^|\| )(?:password|passwort|kennwort): \S/im;
const TABLE_TYPES = ['csv', 'tsv', 'xlsx'];
const PRIVATE_MESSAGE =
  'This looks like a file with passwords or keys, so it is not saved. If it is not, the user can add it in the dashboard';

const THIS_FILE = fileURLToPath(import.meta.url);
/** Next to this file: .js when built, .ts during development. */
const EXTRACT_PROCESS = fileURLToPath(
  new URL(`./extract-process${extname(THIS_FILE)}`, import.meta.url)
);

/** Only for development, where the file is TypeScript. */
const LOADER = extname(THIS_FILE) === '.ts' ? ['--import', 'tsx'] : [];

const TEXT_INSTEAD = '. Pass the text or the key points as "text" instead';

/** `hint` is added to the message when there is another way. */
function typeOf(name: string, hint = ''): string {
  const type = extname(name).slice(1).toLowerCase();
  if (FILE_TYPES.includes(type)) return type;
  throw new UnreadableFileError(
    `OmniMemory cannot read ${type ? `.${type} files` : 'this file'}. It reads ${FILE_TYPES.map((t) => `.${t}`).join(', ')}${hint}`
  );
}

/** Text of a file that the user or an assistant provided as bytes. */
export function readBytes(bytes: Uint8Array, name: string, timeoutMs = TIMEOUT_MS) {
  const type = typeOf(name);
  return new Promise<string>((resolve, reject) => {
    const child = fork(EXTRACT_PROCESS, [], {
      cwd: dirname(THIS_FILE),
      serialization: 'advanced',
      execArgv: [...LOADER, `--max-old-space-size=${MAX_MEMORY_MB}`],
      // Our stdout belongs to the MCP protocol.
      stdio: ['ignore', 2, 2, 'ipc'],
    });
    const finish = (action: () => void) => {
      clearTimeout(timer);
      child.kill();
      action();
    };
    const fail = (message: string) => finish(() => reject(new UnreadableFileError(message)));
    const timer = setTimeout(() => fail('Reading this file takes too long'), timeoutMs);
    child.on('message', (reply: ExtractReply) =>
      'text' in reply ? finish(() => resolve(reply.text)) : fail(reply.problem)
    );
    child.on('error', () => fail('This file could not be read'));
    child.on('exit', () => fail('This file could not be read'));
    child.send({ bytes, type } satisfies ExtractRequest, (err) => {
      if (err) fail('This file could not be read');
    });
  });
}

/** For a path from an assistant. Returns the real path too, without links. */
export async function readPath(given: string): Promise<{ path: string; text: string }> {
  const wanted = /^file:\/\//i.test(given)
    ? fileURLToPath(given)
    : given.replace(/^~(?=[\\/])/, () => homedir());
  // On Windows, only looking at such a path sends the user's login to that computer.
  if (/^[\\/]{2}/.test(wanted)) {
    throw new UnreadableFileError('Files on other computers cannot be read');
  }
  if (!isAbsolute(wanted)) {
    throw new UnreadableFileError('Pass the full path of the file, starting from the root');
  }
  let path: string;
  try {
    path = await realpath(wanted);
  } catch {
    throw new UnreadableFileError(`There is no such file on this computer${TEXT_INSTEAD}`);
  }
  const type = typeOf(path, TEXT_INSTEAD);
  const isPrivate =
    PRIVATE_NAME.test(basename(path)) ||
    path.split(sep).some((folder) => PRIVATE_FOLDERS.has(folder.toLowerCase()));
  if (isPrivate) throw new UnreadableFileError(PRIVATE_MESSAGE);

  const file = await open(path, 'r').catch(() => {
    throw new UnreadableFileError('OmniMemory is not allowed to open this file');
  });
  let bytes: Buffer;
  try {
    const stats = await file.stat();
    if (!stats.isFile()) throw new UnreadableFileError('This is not a file');
    if (stats.size > MAX_FILE_BYTES) {
      throw new UnreadableFileError(`This file is too large (at most ${MAX_FILE_BYTES >> 20} MB)`);
    }
    bytes = await file.readFile();
  } finally {
    await file.close();
  }
  const text = await readBytes(bytes, path);
  if (PRIVATE_KEY.test(text) || (TABLE_TYPES.includes(type) && PASSWORD_COLUMN.test(text))) {
    throw new UnreadableFileError(PRIVATE_MESSAGE);
  }
  return { path, text };
}

/** Name for a document that was given as a file. */
export function titleFromPath(path: string): string {
  return basename(path, extname(path)).replace(/_+/g, ' ').trim() || basename(path);
}
