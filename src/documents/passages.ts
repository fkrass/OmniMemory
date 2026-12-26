/**
 * Splits a document into passages for the search. One vector for a whole document would blur its
 * details, so that a question about one of them does not find it.
 */

/** Long enough to be understood by itself, short enough to be about one thing. */
const TARGET_LENGTH = 900;
/** A heading only starts a new passage if the one before it has at least this length. */
const MIN_LENGTH = 200;

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });

export interface Passage {
  /** The headings above it, such as "Page 4" or "Results, Second test". */
  place: string;
  text: string;
}

/** The same text with uniform line breaks, without control characters and extra empty lines. */
export function cleanText(text: string): string {
  const lines = text
    .normalize('NFC')
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufeff\u00ad]/g, '')
    .split('\n')
    .map((line) => line.trimEnd());
  return lines
    .filter((line, index) => line || lines[index - 1])
    .join('\n')
    .trim();
}

interface Block {
  text: string;
  place: string;
  hasHeading: boolean;
}

/** Paragraphs, each with its headings. Line breaks stay part of the text. */
function toBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const headings: string[] = [];
  let current: Block | null = null;
  let onlyHeadings = false;
  for (const line of text.split(/(?<=\n)/)) {
    const heading = line.match(/^(#{1,6})\s+(\S.*)$/m);
    if (heading) {
      const level = heading[1].length;
      headings.length = Math.min(headings.length, level - 1);
      headings[level - 1] = heading[2].trim();
    }
    if (!current || (heading && !onlyHeadings)) {
      current = { text: '', place: '', hasHeading: false };
      blocks.push(current);
      onlyHeadings = true;
    }
    current.text += line;
    if (heading) current.hasHeading = true;
    current.place = headings.filter(Boolean).join(', ');
    if (line.trim() && !heading) onlyHeadings = false;
    // An empty line ends a paragraph, but a heading stays with what follows it.
    if (!line.trim() && !onlyHeadings) current = null;
  }
  return blocks;
}

/** Pieces of at most the target length: whole sentences or lines if possible. */
function toPieces(text: string): string[] {
  if (text.length <= TARGET_LENGTH) return [text];
  const pieces: string[] = [];
  for (const { segment } of sentences.segment(text)) {
    const last = pieces.length - 1;
    if (last >= 0 && pieces[last].length + segment.length <= TARGET_LENGTH) {
      pieces[last] += segment;
      continue;
    }
    let rest = segment;
    while (rest.length > TARGET_LENGTH) {
      const space = rest.lastIndexOf(' ', TARGET_LENGTH - 1) + 1;
      let end = space > MIN_LENGTH ? space : TARGET_LENGTH;
      // Do not cut a character that takes two places, such as an emoji.
      if (/[\ud800-\udbff]/.test(rest[end - 1])) end -= 1;
      pieces.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    pieces.push(rest);
  }
  return pieces;
}

/** Put together, the passages are exactly the text again. */
export function toPassages(text: string): Passage[] {
  const passages: Passage[] = [];
  let open = false;
  for (const block of toBlocks(text)) {
    for (const [index, piece] of toPieces(block.text).entries()) {
      const last = passages[passages.length - 1];
      const startsSection = block.hasHeading && index === 0;
      if (
        !open ||
        last.text.length + piece.length > TARGET_LENGTH ||
        (startsSection && last.text.length >= MIN_LENGTH)
      ) {
        passages.push({ place: block.place, text: piece });
        open = true;
      } else {
        last.text += piece;
      }
    }
  }
  return passages;
}
