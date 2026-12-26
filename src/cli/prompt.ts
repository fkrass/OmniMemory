/**
 * Questions in the terminal. Works with typed answers as well as piped ones.
 */

import { createInterface, type Interface } from 'node:readline';
import { Writable } from 'node:stream';

export type Ask = (question: string) => Promise<string>;

/** Missing answers count as empty. */
export function createPrompt(): { ask: Ask; close: () => void } {
  const rl = createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  return {
    ask: async (question) => {
      process.stdout.write(question);
      const { value, done } = await lines.next();
      if (done) process.stdout.write('\n');
      return done ? '' : String(value).trim();
    },
    close: () => rl.close(),
  };
}

/** Like createPrompt, but what is typed does not appear on the screen. */
export function createPasswordPrompt(): { ask: Ask; close: () => void } {
  if (!process.stdin.isTTY) return createPrompt();
  let rl: Interface | undefined;
  return {
    ask: (question) =>
      new Promise((resolve, reject) => {
        process.stdout.write(question);
        const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
        rl = createInterface({ input: process.stdin, output: silent, terminal: true });
        rl.on('SIGINT', () => reject(new Error('Cancelled')));
        rl.question('', (answer) => {
          rl?.close();
          process.stdout.write('\n');
          resolve(answer);
        });
      }),
    close: () => rl?.close(),
  };
}
