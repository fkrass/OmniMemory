/**
 * Measures how well recall works with the real search model: npm run test:recall
 *
 * Stores the facts from recall-data.ts among many similar ones in a temporary database, asks
 * the questions, and fails if fewer than the expected share is answered. Pass the number of
 * extra facts as an argument (default 800).
 *
 * With "--scores" it prints how close the facts are to each question instead, to choose the limit
 * in vault.ts. Only for every second question. The others are for checking the choice.
 */

import { join } from 'node:path';
import { loadConfig } from '../config/config.js';
import type { Memory } from '../core/types.js';
import { NOTHING_FITS_NOTICE, Vault, WEAK_NOTICE } from '../core/vault.js';
import { SqliteStore } from '../persistence/sqlite-store.js';
import { GemmaEmbedder } from '../search/embedder.js';
import { makeTempDir } from './helpers.js';
import {
  BROAD,
  CHINESE,
  CROSS_LANGUAGE,
  ENGLISH,
  GERMAN,
  LINKS,
  NOT_SAVED,
  NOTES,
  TWO_STEP,
  UNRELATED,
  UPDATES,
  type Entry,
  type Fact,
} from './recall-data.js';
import { DOCUMENTS } from './recall-documents.js';

const args = process.argv.slice(2);
const showScores = args.includes('--scores');
const extraFacts = Number(args.find((arg) => !arg.startsWith('--')) ?? 800);

/** Always the same sequence, so that results can be compared. */
let seed = 7;
function random(max: number): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x7fffffff) * max);
}
const pick = <T>(items: T[]): T => items[random(items.length)];
const words = (text: string) => text.split(' ');

const FIRST = words(
  'Anna Ben Carla David Elena Farid Grace Hiro Ines Jonas Kavya Liam Maria Noah Olga Pavel'
);
const LAST = words('Klein Tan Ortiz Weber Rossi Kim Novak Silva Berg Lim');
const PROJECTS = words('Vega Lyra Draco Cygnus Hydra Pavo Lupus Corvus Norma Ara');
const ZH_PEOPLE = words('王伟 李芳 张敏 刘静 杨磊 黄洋 吴艳 徐勇');
const person = () => `${pick(FIRST)} ${pick(LAST)}`;
const date = () => `${1 + random(28)} ${pick(['May', 'June', 'July'])}`;

const GENERATORS: Array<() => Fact> = [
  () => [`Invoice INV-${3000 + random(6999)}`, 'status', pick(['paid', 'unpaid', 'overdue'])],
  () => [
    `Server ${pick(['web', 'db'])}-${10 + random(89)}`,
    'ip_address',
    `10.1.${random(255)}.${random(255)}`,
  ],
  () => [person(), 'phone', `+44 ${7000000000 + random(999999999)}`],
  () => [
    person(),
    'lives_in',
    pick(words('Berlin Bangkok Lisbon Oslo Taipei Madrid Dublin Seoul')),
  ],
  () => [person(), 'allergic_to', pick(words('shellfish dairy gluten soy sesame eggs'))],
  () => [person(), 'likes', pick(words('pop techno hiking chess ramen surfing'))],
  () => [`Project ${pick(PROJECTS)} ${random(99)}`, 'owner', person()],
  () => [`Project ${pick(PROJECTS)} ${random(99)}`, 'deadline', date()],
  () => [`Client ${pick(PROJECTS)} ${pick(LAST)}`, 'contact', person()],
  () => [person(), 'wohnt in', pick(words('Hamburg München Köln Bremen Dresden Wien'))],
  () => [`Projekt ${pick(words('Adler Biber Dachs Fuchs'))} ${random(99)}`, 'Leiter', person()],
  () => [pick(ZH_PEOPLE), '居住在', pick(words('北京 上海 深圳 武汉 西安 南京'))],
  () => [pick(ZH_PEOPLE), '对什么过敏', pick(words('牛奶 花生 鸡蛋 芒果 大豆'))],
];

const id = (fact: { entity: string; relationship: string; value: string }) =>
  `${fact.entity}|${fact.relationship}|${fact.value}`;

/** One line per question: kind, score of the best fitting fact and its rank, best scores, spread. */
async function printScores(
  vault: Vault,
  store: SqliteStore,
  embedder: GemmaEmbedder
): Promise<void> {
  const facts = vault.getMemories();
  const vectors = store.vectorsFor(
    facts.map((fact) => fact.id),
    embedder.model
  );
  const show = async (kind: string, question: string, fits: (fact: Memory) => boolean) => {
    const query = await embedder.embedQuery(question);
    const scored = facts
      .map((fact) => {
        const vector = vectors.get(fact.id)!;
        return { fact, score: query.reduce((sum, x, i) => sum + x * vector[i], 0) };
      })
      .sort((a, b) => b.score - a.score);
    const rank = scored.findIndex(({ fact }) => fits(fact));
    const mean = scored.reduce((sum, { score }) => sum + score, 0) / scored.length;
    const spread = Math.sqrt(
      scored.reduce((sum, { score }) => sum + (score - mean) ** 2, 0) / scored.length
    );
    const numbers = [
      rank < 0 ? NaN : scored[rank].score,
      ...[0, 1, 2, 9].map((i) => scored[i].score),
      mean,
      spread,
    ];
    const texts = [question, id(scored[0].fact)];
    console.log(
      ['SCORE', kind, rank + 1, ...numbers.map((n) => n.toFixed(3)), ...texts].join('\t')
    );
  };
  const half = <T>(items: T[]) => items.filter((_, index) => index % 2 === 0);
  const is = (fact: Fact) => (memory: Memory) => id(memory) === fact.join('|');

  for (const [kind, entries] of Object.entries({ ENGLISH, GERMAN, CHINESE, CROSS_LANGUAGE })) {
    const questions = entries.flatMap((entry) => entry.questions.map((q) => ({ ...entry, q })));
    for (const { q, fact } of half(questions)) await show(kind, q, is(fact));
  }
  for (const { note, questions } of half(NOTES)) {
    for (const [part, question] of Object.entries(questions)) {
      await show('NOTES', question, (m) => m.note?.title === note.title && m.note.part === part);
    }
  }
  for (const { question, needs } of half(TWO_STEP)) {
    await show('TWO_STEP', question, (m) => needs.some((fact) => is(fact)(m)));
  }
  for (const { question, entities } of half(BROAD)) {
    await show('BROAD', question, (m) => entities.some((name) => m.entity.startsWith(name)));
  }
  for (const question of half(NOT_SAVED)) await show('NOT_SAVED', question, () => false);
  for (const [language, questions] of Object.entries(UNRELATED)) {
    for (const question of half(questions))
      await show(`UNRELATED ${language}`, question, () => false);
  }
}

async function main(): Promise<void> {
  const temp = makeTempDir();
  const embedder = new GemmaEmbedder(loadConfig().modelDir);
  const store = new SqliteStore(join(temp.dir, 'recall.db'));
  const vault = new Vault(store, embedder);
  let failed = false;

  try {
    if (!embedder.isDownloaded()) console.log('Downloading the search model...');
    await embedder.load();
    // From here on the model's process has no network, because it must not need one any more.
    await embedder.close();
    process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import data:text/javascript,globalThis.fetch=()=>Promise.reject(Error('offline'))`;
    await embedder.load();

    const known = [
      ...[...ENGLISH, ...GERMAN, ...CHINESE].map((entry) => entry.fact),
      ...UPDATES.map((update) => update.old),
    ];
    const extra = Array.from({ length: extraFacts }, () => pick(GENERATORS)());
    let start = Date.now();
    for (const [entity, relationship, value] of [...known, ...LINKS, ...extra]) {
      vault.remember({ entity, relationship, value });
    }
    for (const { note } of NOTES) vault.saveNote(note);
    await vault.indexPending();
    const total = vault.getStats().totalMemories;
    console.log(`${total} facts, ${((Date.now() - start) / total).toFixed(0)} ms each to index`);

    if (showScores) {
      await printScores(vault, store, embedder);
      return;
    }

    const ask = async (semantic: string, limit: number) => {
      const { memories, connected, notice } = await vault.query({ semantic, limit });
      if (notice && ![NOTHING_FITS_NOTICE, WEAK_NOTICE].includes(notice)) throw new Error(notice);
      return { memories, direct: memories.map(id), connected: connected.map(id), notice };
    };
    /** Right answers that came with the note that nothing clearly fits. */
    let markedWeak = 0;
    const countRank = (rank: number, question: string, notice?: string) => {
      if (rank >= 0 && rank < 3) {
        if (notice) markedWeak += 1;
        return 1;
      }
      console.log(`     missed: ${question}${rank > 0 ? ` (position ${rank + 1})` : ''}`);
      return 0;
    };

    const report = (
      name: string,
      first: number,
      topThree: number,
      count: number,
      minimum: number
    ) => {
      const share = topThree / count;
      const ok = share >= minimum;
      if (!ok) failed = true;
      console.log(
        `${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(16)} first ${first}/${count}, top 3 ${topThree}/${count} (needs ${minimum * 100}%)`
      );
    };

    const measure = async (name: string, entries: Entry[], minimum: number) => {
      let [first, topThree, count] = [0, 0, 0];
      for (const { fact, questions } of entries) {
        for (const question of questions) {
          const { direct, notice } = await ask(question, 10);
          const rank = direct.indexOf(fact.join('|'));
          count += 1;
          if (rank === 0) first += 1;
          topThree += countRank(rank, question, notice);
        }
      }
      report(name, first, topThree, count, minimum);
      return count;
    };

    start = Date.now();
    let asked = await measure('English', ENGLISH, 0.9);
    asked += await measure('German', GERMAN, 0.9);
    asked += await measure('Chinese', CHINESE, 0.9);
    asked += await measure('Other language', CROSS_LANGUAGE, 0.8);

    let [first, topThree] = [0, 0];
    for (const { note, questions } of NOTES) {
      for (const [part, question] of Object.entries(questions)) {
        const { memories, notice } = await ask(question, 10);
        const rank = memories.findIndex(
          (memory) => memory.note?.title === note.title && memory.note.part === part
        );
        if (rank === 0) first += 1;
        topThree += countRank(rank, question, notice);
      }
    }
    report('Work notes', first, topThree, NOTES.length * 4, 0.85);
    asked += NOTES.length * 4;

    [first, topThree] = [0, 0];
    for (const { question, entities } of BROAD) {
      const { memories, notice } = await ask(question, 10);
      const rank = memories.findIndex((m) => entities.some((name) => m.entity.startsWith(name)));
      if (rank === 0) first += 1;
      topThree += countRank(rank, question, notice);
    }
    report('Broad questions', first, topThree, BROAD.length, 0.9);
    asked += BROAD.length;

    const codeOf = ([entity, relationship, value]: Fact) =>
      ({
        status: entity.replace('Invoice ', ''),
        ip_address: value,
        phone: value.replace('+44 ', ''),
      })[relationship];
    const codes = extra.filter((fact) => codeOf(fact)).slice(0, 60);
    asked += await measure(
      'Exact codes',
      codes.map((fact) => ({ fact, questions: [`what do we know about ${codeOf(fact)}`] })),
      0.95
    );
    console.log(`${((Date.now() - start) / asked).toFixed(0)} ms per question`);

    const answered = asked;
    const share = (part: number, all: number) => `${part}/${all}`;
    const markedOk = markedWeak / answered <= 0.1;
    if (!markedOk) failed = true;
    console.log(
      `${markedOk ? 'ok  ' : 'FAIL'} Right answers marked as weak ${share(markedWeak, answered)} (at most 10%)`
    );

    // The limits were chosen with the first half of these, so the second half is the real check.
    const refused = async (questions: string[], show: boolean) => {
      let [nothing, weak] = [0, 0];
      for (const question of questions) {
        const { direct, notice } = await ask(question, 10);
        if (notice === NOTHING_FITS_NOTICE) nothing += 1;
        else if (notice === WEAK_NOTICE) weak += 1;
        else if (show) console.log(`     not refused: ${question} (${direct[0]})`);
      }
      return { nothing, weak, count: questions.length };
    };
    for (const [language, questions] of Object.entries(UNRELATED)) {
      for (const [name, part] of [
        ['', 0],
        [', second half', 1],
      ] as const) {
        const half = questions.filter((_, index) => index % 2 === part);
        const { nothing, weak, count } = await refused(half, true);
        const ok = (nothing + weak) / count >= 0.85;
        if (!ok) failed = true;
        console.log(
          `${ok ? 'ok  ' : 'FAIL'} Unrelated, ${language}${name}: nothing ${share(nothing, count)}, marked as weak ${share(weak, count)} (together at least 85%)`
        );
      }
    }
    const unknown = await refused(NOT_SAVED, false);
    console.log(
      `     Never saved, but close to real facts: nothing ${share(unknown.nothing, unknown.count)}, marked as weak ${share(unknown.weak, unknown.count)} (no minimum)`
    );

    let withLinks = 0;
    let withoutLinks = 0;
    for (const { question, needs } of TWO_STEP) {
      const { direct, connected } = await ask(question, 5);
      const has = (found: string[]) => needs.every((fact) => found.includes(fact.join('|')));
      if (has(direct)) withoutLinks += 1;
      if (has([...direct, ...connected])) withLinks += 1;
      else console.log(`     missed: ${question}`);
    }
    const enough = withLinks / TWO_STEP.length >= 0.85;
    if (!enough) failed = true;
    console.log(
      `${enough ? 'ok  ' : 'FAIL'} Two-step questions ${withLinks}/${TWO_STEP.length} (without links ${withoutLinks}, needs 85%)`
    );

    let spotted = 0;
    let others = 0;
    for (const update of UPDATES) {
      const [entity, relationship, value] = update.new;
      const { memory } = vault.remember({ entity, relationship, value });
      const similar = (await vault.similarFacts(memory)).map(id);
      if (similar.includes(update.old.join('|'))) spotted += 1;
      else console.log(`     missed: ${id(memory)}`);
      others += similar.filter((other) => other !== update.old.join('|')).length;
      vault.forget([memory.id]);
    }
    const offered = spotted / UPDATES.length;
    if (offered < 0.8) failed = true;
    console.log(
      `${offered < 0.8 ? 'FAIL' : 'ok  '} Outdated facts   ${spotted}/${UPDATES.length} offered for replacing (needs 80%), plus ${(others / UPDATES.length).toFixed(1)} others each time`
    );
    // Last, so that the numbers above are about facts alone.
    for (const { title, project, about, text } of DOCUMENTS) {
      await vault.saveDocument({ title, project, about, text, complete: true }, false);
    }
    start = Date.now();
    await vault.indexDocuments();
    const { passages: parts } = vault.getStats();
    console.log(`${parts} document parts, ${((Date.now() - start) / parts).toFixed(0)} ms each`);
    [first, topThree] = [0, 0];
    const documentQuestions = DOCUMENTS.flatMap(({ questions }) => questions);
    for (const [question, answer] of documentQuestions) {
      const { passages } = await vault.query({ semantic: question, limit: 10 });
      const rank = passages.findIndex(({ text }) => text.includes(answer));
      if (rank === 0) first += 1;
      topThree += countRank(rank, question);
    }
    report('Documents', first, topThree, documentQuestions.length, 0.85);
    const unrelated = Object.values(UNRELATED).flat();
    let withParts = 0;
    for (const question of unrelated) {
      const { passages } = await vault.query({ semantic: question, limit: 10 });
      if (passages.length > 0) withParts += 1;
    }
    const quiet = withParts / unrelated.length <= 0.1;
    if (!quiet) failed = true;
    console.log(
      `${quiet ? 'ok  ' : 'FAIL'} Unrelated questions that returned parts of documents ${share(withParts, unrelated.length)} (at most 10%)`
    );
  } finally {
    await vault.close();
    temp.remove();
  }
  if (failed) process.exitCode = 1;
}

await main();
