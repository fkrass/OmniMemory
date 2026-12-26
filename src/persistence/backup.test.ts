import { describe, expect, it } from 'vitest';
import { decryptBackup, encryptBackup } from './backup.js';

const PASSWORD = 'correct horse';
const data = Buffer.from('User lives_in Toronto '.repeat(50));

describe('backup files', () => {
  const file = encryptBackup(data, PASSWORD);

  it('can be opened with the password only', () => {
    expect(decryptBackup(file, PASSWORD).equals(data)).toBe(true);
    expect(() => decryptBackup(file, 'wrong horse')).toThrow('Wrong password');
  });

  it('do not contain readable memories', () => {
    expect(file.includes('Toronto')).toBe(false);
  });

  it('are different each time', () => {
    expect(encryptBackup(data, PASSWORD).equals(file)).toBe(false);
  });

  it.each([5, 15, 35, 60, 500])('are refused when byte %i was changed', (position) => {
    const changed = Buffer.from(file);
    changed[position] ^= 1;
    expect(() => decryptBackup(changed, PASSWORD)).toThrow();
  });

  it('are refused when cut off, and other files too', () => {
    expect(() => decryptBackup(file.subarray(0, 300), PASSWORD)).toThrow('Wrong password');
    expect(() => decryptBackup(Buffer.from('hello'), PASSWORD)).toThrow('not an OmniMemory backup');
  });

  it('need a password of some length', () => {
    expect(() => encryptBackup(data, 'short')).toThrow('at least 8');
  });
});
