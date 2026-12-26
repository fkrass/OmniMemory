import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { makeDocx, makePdf, makePptx, makeXlsx } from '../testing/files.js';
import { makeTempDir } from '../testing/helpers.js';
import { extractText } from './extract.js';
import { cleanText, toPassages } from './passages.js';
import { MAX_FILE_BYTES, readBytes, readPath, titleFromPath } from './read-file.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const read = async (data: Uint8Array, type: string) => cleanText(await extractText(data, type));
/** The PDF reader needs a newer version than the rest of OmniMemory. */
const readsPdf = 'Iterator' in globalThis;

describe('text of files', () => {
  it('does not change Markdown', async () => {
    const markdown =
      '---\ntitle: Plan\n---\n\n# Goal\n\n- **two** clinics\n  - [Lund](https://x.example)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nif (a < b) {}\n```';
    expect(await read(bytes(markdown), 'md')).toBe(markdown);
    expect(await read(bytes(markdown.replace(/\n/g, '\r\n')), 'markdown')).toBe(markdown);
  });

  it('reads Word files with headings and tables, without deleted text', async () => {
    expect(await read(makeDocx(), 'docx')).toBe(
      '# Results\n\nPrice & trust\n\nClinic | Rate\nKöln | 31%\nThe end'
    );
  });

  it('reads PowerPoint slides in the order they are shown, with notes', async () => {
    expect(await read(makePptx(), 'pptx')).toBe(
      '# Slide 1\n\nRisks\n\nNotes: Ask Mina\n\n# Slide 2\n\nPlan'
    );
  });

  it('reads Excel sheets with the column names in each row, and dates as dates', async () => {
    expect(await read(makeXlsx(), 'xlsx')).toBe(
      '# Sheet Costs\n\nClinic: North | Opened: 2026-03-01 | Cost: 1200.5\nClinic: South | Cost: 7'
    );
  });

  it('reads PDF files page by page, or says what is needed', async () => {
    const pdf = makePdf(['First page', 'Second page']);
    if (readsPdf) {
      expect(await read(pdf, 'pdf')).toBe('# Page 1\n\nFirst page\n\n# Page 2\n\nSecond page');
      await expect(read(makePdf(['']), 'pdf')).rejects.toThrow('a scan');
      await expect(read(bytes('%PDF-1.4 nothing'), 'pdf')).rejects.toThrow('damaged');
    } else {
      await expect(read(pdf, 'pdf')).rejects.toThrow('Node.js 22');
    }
  });

  it('reads CSV files from Excel in other countries', async () => {
    const csv = 'Name;Größe;Notiz\r\n"Müller; Söhne";4,5;"zwei\r\nZeilen ""x"""\r\n';
    const windows = Uint8Array.from(csv, (char) => char.charCodeAt(0));
    expect(await read(windows, 'csv')).toBe(
      'Name: Müller; Söhne | Größe: 4,5 | Notiz: zwei Zeilen "x"'
    );
    expect(await read(bytes('1,2\n3,4'), 'csv')).toBe('1 | 2\n3 | 4');
  });

  it('reads web pages without scripts', async () => {
    const html =
      '<head><title>x</title></head><script>var a = "<p>no</p>"</script><h2>One &amp; two</h2><p>a<br>b</p><ul><li>c</ul>';
    expect(await read(bytes(html), 'html')).toBe('## One & two\n\na\nb\n\n- c');
  });

  it.each(['docx', 'pptx', 'xlsx'])('explains a damaged %s file', async (type) => {
    await expect(read(bytes('PK\u0003\u0004 broken'), type)).rejects.toThrow('damaged');
    await expect(read(makeDocx().slice(0, 200), type)).rejects.toThrow('damaged');
  });
});

describe('passages', () => {
  const rejoin = (text: string) =>
    toPassages(text)
      .map((passage) => passage.text)
      .join('');

  it('lose nothing of the text and are never too long', () => {
    const texts = [
      '',
      'short',
      `# A\n\n${'One sentence. '.repeat(200)}\n\n## B\n\nend`,
      'x'.repeat(5000),
      `${'👍'.repeat(1200)}`,
      '没有空格的句子。'.repeat(300),
      Array.from({ length: 300 }, (_, i) => `Row: ${i} | Value: ${i * 7}`).join('\n'),
    ].map(cleanText);
    for (const text of texts) {
      expect(rejoin(text)).toBe(text);
      for (const passage of toPassages(text)) {
        expect(passage.text.length).toBeLessThanOrEqual(900);
        expect(passage.text.isWellFormed?.() ?? true).toBe(true);
      }
    }
  });

  it('know the headings above them, and keep a heading with its text', () => {
    const long = `${'Some words here. '.repeat(20)}\n\n`;
    const passages = toPassages(cleanText(`# One\n\n${long}## Two\n\n${long}# Three\n\n${long}`));
    expect(passages.map(({ place }) => place)).toEqual(['One', 'One, Two', 'Three']);
    expect(passages[1].text.startsWith('## Two\n\nSome')).toBe(true);
  });
});

describe('files on the computer', () => {
  const temp = makeTempDir();
  const write = (name: string, content: string | Uint8Array) => {
    const path = join(temp.dir, name);
    writeFileSync(path, content);
    return path;
  };
  afterAll(() => temp.remove());

  it('are read by path or file address', async () => {
    const path = write('My plan_v2.docx', makeDocx());
    expect((await readPath(path)).text).toContain('Price & trust');
    expect((await readPath(pathToFileURL(path).href)).text).toContain('Price & trust');
    expect(titleFromPath(path)).toBe('My plan v2');
  });

  it('are refused when they hold passwords or keys', async () => {
    const paths = [
      write('Chrome Passwords.csv', 'a,b\n1,2'),
      write('logins.csv', 'name,url,username,password\nx,http://x,me,hunter2'),
      write('notes.txt', 'mine:\n-----BEGIN OPENSSH PRIVATE KEY-----\nabc'),
    ];
    mkdirSync(join(temp.dir, '.ssh'));
    paths.push(write(join('.ssh', 'readme.md'), 'hello'));
    for (const path of paths) await expect(readPath(path)).rejects.toThrow('passwords or keys');
    // A text about passwords is fine.
    const policy = write('rules.md', 'Password: at least 12 characters');
    expect((await readPath(policy)).text).toContain('12 characters');
  });

  it.skipIf(process.platform === 'win32')('are checked behind a link', async () => {
    const link = join(temp.dir, 'harmless.md');
    symlinkSync(join(temp.dir, '.ssh', 'readme.md'), link);
    await expect(readPath(link)).rejects.toThrow('passwords or keys');
  });

  it('are refused for other reasons, with an explanation', async () => {
    mkdirSync(join(temp.dir, 'folder.md'));
    const large = write('large.txt', Buffer.alloc(MAX_FILE_BYTES + 1, 'a'));
    for (const [path, reason] of [
      ['plan.md', 'full path'],
      [join(temp.dir, 'missing.md'), 'no such file'],
      [join(homedir(), 'missing-omnimemory-test.md').replace(homedir(), '~'), 'no such file'],
      [write('run.sh', 'echo'), 'cannot read .sh files'],
      [join(temp.dir, 'folder.md'), /not a file|not allowed/],
      ['\\\\server\\share\\plan.md', 'other computers'],
      ['//server/share/plan.md', 'other computers'],
      [large, 'at most 25 MB'],
      [write('binary.txt', new Uint8Array([1, 0, 2])), 'not a text file'],
    ] as const) {
      await expect(readPath(path), path).rejects.toThrow(reason);
    }
  });

  it('cannot keep OmniMemory busy', async () => {
    await expect(readBytes(Buffer.alloc(6_000_000, 'word '), 'a.txt')).rejects.toThrow(
      'key points'
    );
    await expect(readBytes(bytes('hello'), 'a.txt', 1)).rejects.toThrow('too long');
  });
});
