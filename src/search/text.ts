/**
 * Text helpers shared by keyword search, embeddings and the graph.
 */

/** Scripts written without spaces between words, which SQLite cannot split by itself. */
const UNSPACED_TEXT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu;

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

const STOP_WORDS = new Set(
  (
    'a an and are as at be by did do does for from had has have he her his how i in is it its ' +
    'me my of on or our she should that the their them they this to was we were what when where ' +
    'which who whom whose why will with would you your'
  ).split(' ')
);

/** Two spellings of a name are the same node in the graph when their keys match. */
export function nameKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_]+/g, ' ')
    .trim();
}

/** The sentence that is embedded for a fact. */
export function factText(fact: { entity: string; relationship: string; value: string }): string {
  return `${fact.entity} ${fact.relationship.replace(/_/g, ' ')} ${fact.value}`;
}

/** Put spaces between words so SQLite's keyword index can find them in any script. */
export function toSearchText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/_/g, ' ')
    .replace(UNSPACED_TEXT, (run) => {
      const words = [...segmenter.segment(run)].filter((part) => part.isWordLike);
      return ` ${words.map((part) => part.segment).join(' ')} `;
    });
}

/** FTS5 expression matching any meaningful word of the query, or null if there is none. */
export function anyWordExpression(query: string): string | null {
  const words = toSearchText(query)
    .toLowerCase()
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter((word) => word && !STOP_WORDS.has(word));
  if (words.length === 0) return null;
  return [...new Set(words)].map((word) => `"${word}"`).join(' OR ');
}

/**
 * FTS5 expression for the codes in a query: invoice numbers, IP addresses, phone numbers.
 * Embeddings compare meaning, and a code has almost none, so these are looked up literally.
 */
export function codeExpression(query: string): string | null {
  const codes = (query.match(/[\p{L}\p{N}][\p{L}\p{N}.\-_+/:@]*[\p{L}\p{N}]/gu) ?? []).filter(
    (word) => word.length >= 4 && /\p{N}/u.test(word)
  );
  if (codes.length === 0) return null;
  return [...new Set(codes)].map((code) => `"${toSearchText(code)}"`).join(' OR ');
}
