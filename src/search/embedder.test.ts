import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTempDir } from '../testing/helpers.js';
import { GemmaEmbedder } from './embedder.js';
import { isModelDownloaded, MODEL_ID, MODEL_REVISION } from './model-files.js';

const FAKE = fileURLToPath(new URL('../testing/fake-model-process.mjs', import.meta.url));

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('GemmaEmbedder', () => {
  let embedder: GemmaEmbedder;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await embedder?.close();
    vi.restoreAllMocks();
  });

  /** The fake takes its behaviour in place of the model folder. */
  function start(behaviour: string, idleMs?: number): GemmaEmbedder {
    embedder = new GemmaEmbedder(behaviour, idleMs, FAKE);
    return embedder;
  }

  it('starts the model once for several texts at the same time', async () => {
    start('works');
    const vectors = await Promise.all(['a', 'bb', 'ccc'].map((text) => embedder.embedFact(text)));
    expect(vectors.map((v) => v[0] - vectors[0][0])).toEqual([0, 1, 2]);
    expect(new Set(vectors.map((v) => v[1])).size).toBe(1);
  });

  it('ends the process when idle, and starts it again when needed', async () => {
    start('works', 50);
    const [, firstPid] = await embedder.embedQuery('one');
    await vi.waitFor(() => expect(isRunning(firstPid)).toBe(false));
    expect(embedder.isLoaded()).toBe(false);
    const [, secondPid] = await embedder.embedQuery('two');
    expect(secondPid).not.toBe(firstPid);
  });

  it('reports a crash, then recovers', async () => {
    start('works');
    await expect(embedder.embedQuery('crash')).rejects.toThrow('the model stopped (7)');
    expect(await embedder.embedQuery('fine')).toHaveLength(2);
  });

  it('keeps going after a text it cannot handle', async () => {
    start('works');
    await expect(embedder.embedQuery('bad')).rejects.toThrow('bad text');
    expect(await embedder.embedQuery('fine')).toHaveLength(2);
  });

  it('explains why the model is missing, and does not retry at once', async () => {
    start('fails');
    await expect(embedder.load()).rejects.toThrow('no network');
    const load = vi.spyOn(embedder, 'load');
    expect(await embedder.prepare(1000)).toContain('could not be loaded (no network)');
    expect(load).not.toHaveBeenCalled();
  });

  it('does not make the caller wait for a download', async () => {
    start('hangs');
    expect(await embedder.prepare(60_000)).toContain('being downloaded (0%');
  });

  it('can be closed while the model is loading', async () => {
    start('hangs');
    const pending = embedder.embedFact('text');
    const outcome = expect(pending).rejects.toThrow();
    await embedder.close();
    await outcome;
  });

  it('counts the model as downloaded only when every file is there', () => {
    const temp = makeTempDir();
    const files = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_q4.onnx'];
    for (const file of files) {
      const path = join(temp.dir, MODEL_ID, MODEL_REVISION, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '');
    }
    expect(isModelDownloaded(temp.dir)).toBe(false);
    writeFileSync(join(temp.dir, MODEL_ID, MODEL_REVISION, 'onnx/model_q4.onnx_data'), '');
    expect(isModelDownloaded(temp.dir)).toBe(true);
    temp.remove();
  });
});
