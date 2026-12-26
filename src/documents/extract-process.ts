/**
 * Reads one file in a process of its own, started by read-file.ts. Files come from anywhere, and one
 * that is made to take forever or to use all memory must not stop OmniMemory.
 */

import { extractText, UnreadableFileError } from './extract.js';

export interface ExtractRequest {
  bytes: Uint8Array;
  type: string;
}

/** Far more than can be saved. It keeps texts out of OmniMemory that would only slow it down. */
const MAX_TEXT_LENGTH = 5_000_000;

export type ExtractReply = { text: string } | { problem: string };

process.once('message', ({ bytes, type }: ExtractRequest) => {
  extractText(bytes, type)
    .then(
      (text): ExtractReply =>
        text.length > MAX_TEXT_LENGTH
          ? { problem: 'This document is too long. Save its key points instead' }
          : { text },
      (err: unknown): ExtractReply => {
        if (err instanceof UnreadableFileError) return { problem: err.message };
        console.error('⚠️  Could not read a file:', err);
        return { problem: 'This file could not be read' };
      }
    )
    .then((reply) => process.send!(reply, () => process.exit(0)));
});
