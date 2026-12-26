/**
 * Turns the bytes of a file into plain text.
 *
 * Headings become lines starting with "#", as in Markdown. Pages, slides and sheets get such a line
 * too, so that a passage can say where it is from.
 */

import { strFromU8, unzipSync } from 'fflate';

/** Markdown first, because assistants read this list and should prefer it for their own texts. */
export const FILE_TYPES = [
  'md',
  'markdown',
  'txt',
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'csv',
  'tsv',
  'html',
  'htm',
  'vtt',
  'srt',
];

/** Most bytes to unpack. A small zip file can hold far more than fits in memory. */
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;

/** The message is for the user or the assistant. */
export class UnreadableFileError extends Error {}

export async function extractText(bytes: Uint8Array, type: string): Promise<string> {
  switch (type) {
    case 'pdf':
      return pdfText(bytes);
    case 'docx':
      return docxText(unpack(bytes, /^word\/(document|styles|footnotes)\.xml$/));
    case 'pptx':
      return pptxText(unpack(bytes, /^ppt\/(_rels\/|presentation|slides\/|notesSlides\/)/));
    case 'xlsx':
      return xlsxText(unpack(bytes, /^xl\/(_rels\/|workbook|sharedStrings|styles|worksheets\/)/));
    case 'csv':
      return tableText(parseCsv(decode(bytes)));
    case 'tsv':
      return tableText(parseCsv(decode(bytes), '\t'));
    case 'html':
    case 'htm':
      return htmlText(decode(bytes));
    default:
      return decode(bytes);
  }
}

function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes.includes(0)) throw new UnreadableFileError('This is not a text file');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Older Windows programs, above all exports from Excel.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// ── PDF ────────────────────────────────────────────────────────────────────

async function pdfText(bytes: Uint8Array): Promise<string> {
  if (!('Iterator' in globalThis)) {
    throw new UnreadableFileError(
      `Reading PDF files needs Node.js 22 or newer, and this is ${process.version}`
    );
  }
  const { extractText: readPages, getDocumentProxy } = await import('unpdf');
  let pages: string[];
  try {
    const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
    pages = (await readPages(pdf, { mergePages: false })).text;
  } catch (err) {
    const locked = (err as Error).name === 'PasswordException';
    throw new UnreadableFileError(
      locked ? 'This PDF file is protected by a password' : 'This PDF file is damaged'
    );
  }
  if (!pages.some((page) => page.trim())) {
    throw new UnreadableFileError('This PDF file has no text, only pictures of pages (a scan)');
  }
  return pages.map((page, index) => `# Page ${index + 1}\n\n${page}`).join('\n\n');
}

// ── Word, PowerPoint, Excel: zip files with XML ────────────────────────────

type Parts = Map<string, string>;

function unpack(bytes: Uint8Array, wanted: RegExp): Parts {
  let total = 0;
  try {
    const files = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        if (!wanted.test(name) || !/\.(xml|rels)$/.test(name)) return false;
        total += originalSize;
        if (total > MAX_UNPACKED_BYTES) throw new UnreadableFileError('This file is too large');
        return true;
      },
    });
    return new Map(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]));
  } catch (err) {
    if (err instanceof UnreadableFileError) throw err;
    throw new UnreadableFileError('This file is damaged, or protected by a password');
  }
}

function requirePart(parts: Parts, name: string): string {
  const part = parts.get(name);
  if (part === undefined) throw new UnreadableFileError('This file is damaged');
  return part;
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  euro: '€',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
};

function unescapeXml(text: string): string {
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, code: string) => {
    if (code[0] !== '#') return NAMED[code] ?? all;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : all;
  });
}

function attribute(tag: string, name: string): string | undefined {
  const value = tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  return value === undefined ? undefined : unescapeXml(value);
}

/** Text of a Word or PowerPoint part. `ns` is "w" or "a", what both call their text elements. */
function officeText(xml: string, ns: 'w' | 'a', levelOf: (style: string) => number): string {
  const tags = new RegExp(
    `<${ns}:t(?:\\s[^>]*)?>([^<]*)</${ns}:t>|<w:pStyle\\s[^>]*>|<(/?)${ns}:(p|tc|tab|br|cr)(?:\\s[^>]*)?/?>|</${ns}:tr>`,
    'g'
  );
  let output = '';
  let paragraph = '';
  let level = 0;
  let inCell = false;
  for (const match of xml.matchAll(tags)) {
    const [tag, text, slash, name] = match;
    if (text !== undefined) paragraph += unescapeXml(text);
    else if (tag.startsWith('<w:pStyle')) level = levelOf(attribute(tag, 'w:val') ?? '');
    else if (tag === `</${ns}:tr>`) output = `${output.replace(/ \| $/, '')}\n`;
    else if (name === 'tab') paragraph += '\t';
    else if (name === 'br' || name === 'cr') paragraph += inCell ? ' ' : '\n';
    else if (name === 'tc') {
      inCell = slash !== '/';
      if (!inCell) output = `${output.trimEnd()} | `;
    } else if (slash === '/') {
      const line = paragraph.trim();
      if (line && level > 0 && !inCell) output += `\n${'#'.repeat(level)} ${line}\n\n`;
      else if (line) output += line + (inCell ? ' ' : '\n\n');
      paragraph = '';
      level = 0;
    }
  }
  return output;
}

function docxText(parts: Parts): string {
  // Programs in other languages use other ids for the same headings, but the names are the same.
  const levels = new Map<string, number>();
  for (const [style] of (parts.get('word/styles.xml') ?? '').matchAll(
    /<w:style\s[^>]*>\s*<w:name\s[^>]*>/g
  )) {
    const level = style.match(/w:name\s[^>]*w:val="heading ([1-6])"/i)?.[1];
    const id = attribute(style, 'w:styleId');
    if (id && level) levels.set(id, Number(level));
    if (id && /w:val="title"/i.test(style)) levels.set(id, 1);
  }
  const read = (name: string) => {
    // The same text box is in the file twice, for new and for old versions of Word.
    const xml = parts.get(name)?.replace(/<mc:Fallback>[^]*?<\/mc:Fallback>/g, '') ?? '';
    return officeText(xml, 'w', (style) => levels.get(style) ?? 0);
  };
  requirePart(parts, 'word/document.xml');
  const notes = read('word/footnotes.xml').trim();
  return read('word/document.xml') + (notes ? `\n# Footnotes\n\n${notes}` : '');
}

/** Files that a part refers to, by the id it uses for them. */
function relations(parts: Parts, name: string): Map<string, { type: string; path: string }> {
  const folder = name.slice(0, name.lastIndexOf('/') + 1);
  const xml = parts.get(`${folder}_rels/${name.slice(folder.length)}.rels`) ?? '';
  const found = new Map<string, { type: string; path: string }>();
  for (const [tag] of xml.matchAll(/<Relationship\s[^>]*>/g)) {
    const target = attribute(tag, 'Target') ?? '';
    const path = new URL(target, `file:///${folder}`).pathname.slice(1);
    found.set(attribute(tag, 'Id') ?? '', { type: attribute(tag, 'Type') ?? '', path });
  }
  return found;
}

function pptxText(parts: Parts): string {
  const files = relations(parts, 'ppt/presentation.xml');
  const slides = [...requirePart(parts, 'ppt/presentation.xml').matchAll(/<p:sldId\s[^>]*>/g)];
  return slides
    .map(([tag], index) => {
      const path = files.get(attribute(tag, 'r:id') ?? '')?.path ?? '';
      const text = officeText(parts.get(path) ?? '', 'a', () => 0);
      const notes = [...relations(parts, path).values()]
        .filter(({ type }) => type.endsWith('/notesSlide'))
        .map((note) => officeText(parts.get(note.path) ?? '', 'a', () => 0).trim())
        // The page number of the notes is a text too.
        .filter((note) => !/^\d*$/.test(note));
      return [`# Slide ${index + 1}`, text, ...notes.map((note) => `Notes: ${note}`)].join('\n\n');
    })
    .join('\n\n');
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Excel counts days from here, give or take a leap day that never was. */
const EXCEL_START = Date.UTC(1899, 11, 30);

/** For each cell style, whether it shows the number as a date. */
function dateStyles(xml: string): boolean[] {
  const custom = new Map<string, boolean>();
  for (const [tag] of xml.matchAll(/<numFmt\s[^>]*>/g)) {
    const format = (attribute(tag, 'formatCode') ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    custom.set(attribute(tag, 'numFmtId') ?? '', /[dy]/i.test(format));
  }
  const cells = xml.match(/<cellXfs[^]*?<\/cellXfs>/)?.[0] ?? '';
  return [...cells.matchAll(/<xf\s[^>]*>/g)].map(([tag]) => {
    const id = attribute(tag, 'numFmtId') ?? '0';
    return custom.get(id) ?? ((Number(id) >= 14 && Number(id) <= 17) || id === '22');
  });
}

function xlsxText(parts: Parts): string {
  const texts = (xml: string) =>
    [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(([, text]) => unescapeXml(text)).join('');
  const shared = [
    ...(parts.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([^]*?)<\/si>|<si\/>/g),
  ].map(([, item = '']) => texts(item.replace(/<rPh[^]*?<\/rPh>/g, '')));
  const isDate = dateStyles(parts.get('xl/styles.xml') ?? '');
  const files = relations(parts, 'xl/workbook.xml');

  const cellText = (tag: string, content: string): string => {
    const value = unescapeXml(content.match(/<v(?:\s[^>]*)?>([^<]*)<\/v>/)?.[1] ?? '');
    const type = attribute(tag, 't');
    if (type === 's') return shared[Number(value)] ?? '';
    if (type === 'inlineStr') return texts(content);
    if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
    if ((!type || type === 'n') && value && isDate[Number(attribute(tag, 's') ?? -1)]) {
      const date = new Date(EXCEL_START + Math.round(Number(value) * MS_PER_DAY));
      if (Number.isNaN(date.getTime())) return value;
      return date
        .toISOString()
        .replace(/T00:00:00.*$|:\d\d\.\d+Z$/, '')
        .replace('T', ' ');
    }
    return value;
  };

  const sheets = [...requirePart(parts, 'xl/workbook.xml').matchAll(/<sheet\s[^>]*>/g)];
  return sheets
    .map(([sheet]) => {
      const xml = parts.get(files.get(attribute(sheet, 'r:id') ?? '')?.path ?? '') ?? '';
      const rows = [...xml.matchAll(/<row(?:\s[^>]*)?>([^]*?)<\/row>/g)].map(([, row]) => {
        const cells: string[] = [];
        for (const [, tag, content = ''] of row.matchAll(
          /(<c(?:\s[^>]*?)?)(?:\/>|>([^]*?)<\/c>)/g
        )) {
          const letters = attribute(tag, 'r')?.match(/^[A-Z]{1,3}/)?.[0];
          const column = letters
            ? [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1
            : cells.length;
          cells[column] = cellText(tag, content);
        }
        return Array.from(cells, (cell) => cell ?? '');
      });
      return `# Sheet ${attribute(sheet, 'name') ?? ''}\n\n${tableText(rows)}`;
    })
    .join('\n\n');
}

// ── Tables ─────────────────────────────────────────────────────────────────

/**
 * One line per row. Each value gets the name of its column, because a passage from the middle of a
 * table does not have the first row.
 */
function tableText(rows: string[][]): string {
  const filled = rows.filter((row) => row.some((cell) => cell.trim()));
  const [names = [], ...rest] = filled;
  const hasNames =
    rest.length > 0 &&
    names.filter((name) => name.trim()).length > 1 &&
    names.every((name) => !/^[\d\s.,%€$-]+$/.test(name));
  const clean = (cell: string) => cell.replace(/\s+/g, ' ').trim();
  const line = (row: string[], header?: string[]) =>
    row
      .map((cell, index) => {
        const name = clean(header?.[index] ?? '');
        return cell.trim() && name ? `${name}: ${clean(cell)}` : clean(cell);
      })
      .filter(Boolean)
      .join(' | ');
  return (hasNames ? rest.map((row) => line(row, names)) : filled.map((row) => line(row))).join(
    '\n'
  );
}

function parseCsv(text: string, separator?: string): string[][] {
  const firstLine = text.slice(0, text.search(/[\r\n]|$/));
  // Excel uses semicolons in countries where the comma is part of a number.
  const mark = separator ?? (firstLine.split(';').length > firstLine.split(',').length ? ';' : ',');
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    rows[rows.length - 1].push(cell);
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === mark) endCell();
    else if (char === '\n') {
      endCell();
      rows.push([]);
    } else if (char !== '\r') cell += char;
  }
  endCell();
  return rows;
}

// ── HTML ───────────────────────────────────────────────────────────────────

function htmlText(html: string): string {
  const text = html
    .replace(/<!--[^]*?-->|<(script|style|head|noscript|template|svg)\b[^]*?<\/\1\s*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/<h([1-6])\b[^>]*>/gi, (_all, level) => `\n\n${'#'.repeat(Number(level))} `)
    .replace(/<(?:br|\/tr|\/li)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<\/?(?:p|div|h[1-6]|section|article|table|ul|ol|blockquote|pre)\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '');
  return unescapeXml(text)
    .split('\n')
    .map((line) => line.trim().replace(/ \|$/, ''))
    .join('\n');
}
