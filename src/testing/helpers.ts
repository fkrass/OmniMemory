/**
 * Shared by the tests. Nothing here touches the user's own data folder.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Embedder } from '../search/embedder.js';
import type { Memory } from '../core/types.js';

export function makeTempDir(): { dir: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'omnimemory-test-'));
  // Windows cannot delete a file that a process is still closing.
  const remove = () => rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  return { dir, remove };
}

export function makeMemory(overrides: Partial<Memory> & { id: string }): Memory {
  return {
    entity: 'User',
    relationship: 'prefers',
    value: 'tea',
    confidence: 0.9,
    source: 'test',
    timestamp: new Date(),
    ...overrides,
  };
}

/** Words that mean the same get the same position in the vector. */
const CONCEPTS = [
  ['city', 'home', 'lives', 'toronto'],
  ['database', 'postgresql', 'stores'],
  ['car', 'drives', 'mazda'],
  ['atlas'],
  ['orion'],
  ['owner', 'runs', 'priya'],
  ['drinks', 'coffee', 'tea'],
  ['works', 'project', 'job'],
];

/** Stands in for the real model: knows a few synonyms and is instant. */
export class FakeEmbedder implements Embedder {
  model = 'fake-1';
  /** What prepare() answers. Null = ready. */
  problem: string | null = null;
  failEmbedding = false;
  /** Texts containing this word cannot be indexed yet. */
  holdBack: string | null = null;
  embedded: string[] = [];
  private held: Array<(err: Error) => void> = [];

  async prepare(): Promise<string | null> {
    return this.problem;
  }

  async embedQuery(text: string): Promise<Float32Array> {
    return this.embed(text);
  }

  async embedFact(text: string): Promise<Float32Array> {
    if (this.holdBack && text.includes(this.holdBack)) {
      return new Promise((_resolve, reject) => this.held.push(reject));
    }
    this.embedded.push(text);
    return this.embed(text);
  }

  async embedPassage(title: string, text: string): Promise<Float32Array> {
    return this.embedFact(`${title} ${text}`);
  }

  /** Like the real one, this ends what is still waiting. */
  async close(): Promise<void> {
    for (const reject of this.held.splice(0)) reject(new Error('closed'));
  }

  private async embed(text: string): Promise<Float32Array> {
    if (this.failEmbedding) throw new Error('model broke');
    const words = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u));
    const vector = Float32Array.from([
      0.1,
      ...CONCEPTS.map((concept) => (concept.some((word) => words.has(word)) ? 1 : 0)),
    ]);
    const length = Math.hypot(...vector);
    return vector.map((x) => x / length);
  }
}
