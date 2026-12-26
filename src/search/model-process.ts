/**
 * Runs the search model in a process of its own, started by GemmaEmbedder.
 *
 * The model needs about 700 MB. The library keeps most of that even after the model is
 * unloaded, but ending the process gives all of it back.
 */

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AutoConfig, env, pipeline } from '@huggingface/transformers';
import {
  getModelFolder,
  isModelDownloaded,
  MODEL_BYTES,
  MODEL_DTYPE,
  MODEL_ID,
  MODEL_REVISION,
} from './model-files.js';

export interface ModelRequest {
  id: number;
  text: string;
}

export type ModelReply =
  | { type: 'progress'; percent: number }
  | { type: 'ready' }
  | { type: 'failed'; message: string }
  | { type: 'vector'; id: number; vector: Float32Array }
  | { type: 'error'; id: number; message: string };

/** A download still in progress writes all the time, so an older file was abandoned. */
const ABANDONED_MS = 10 * 60 * 1000;

const reply = (message: ModelReply) => process.send?.(message);
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Closing Claude during a download leaves a partial file of up to 174 MB behind. */
function removeAbandonedDownloads(modelDir: string): void {
  const folder = getModelFolder(modelDir);
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder, { recursive: true, encoding: 'utf-8' })) {
    if (!name.includes('.tmp.')) continue;
    const file = join(folder, name);
    if (Date.now() - statSync(file).mtimeMs > ABANDONED_MS) rmSync(file, { force: true });
  }
}

async function loadModel(modelDir: string) {
  const downloaded = isModelDownloaded(modelDir);
  if (!downloaded) removeAbandonedDownloads(modelDir);
  // The library looks up a model on Hugging Face if it only has the name, even when all files are
  // here, and fails without a connection. So give it the folder once the download is complete.
  const source = downloaded ? getModelFolder(modelDir) : MODEL_ID;
  env.allowRemoteModels = !downloaded;
  const options = {
    revision: MODEL_REVISION,
    cache_dir: modelDir,
    local_files_only: downloaded,
  };
  const config = await AutoConfig.from_pretrained(source, options);
  // Without these, the image and audio parts would be downloaded and loaded as well.
  Object.assign(config, { vision_config: null, audio_config: null });
  let lastPercent = -1;
  return pipeline('feature-extraction', source, {
    ...options,
    config,
    dtype: MODEL_DTYPE,
    device: 'cpu',
    progress_callback: (event: { status: string; loaded?: number }) => {
      if (event.status !== 'progress_total' || event.loaded === undefined) return;
      // The library's own percentage includes the image and audio parts, which are left out.
      const percent = Math.min(100, Math.floor((event.loaded / MODEL_BYTES) * 100));
      if (percent === lastPercent) return;
      lastPercent = percent;
      reply({ type: 'progress', percent });
    },
  });
}

// The program that started this one has ended, so nobody needs the model any more.
process.on('disconnect', () => process.exit(0));

try {
  const model = await loadModel(process.argv[2]);
  process.on('message', ({ id, text }: ModelRequest) => {
    model(text, { pooling: 'mean', normalize: true }).then(
      (output) =>
        reply({ type: 'vector', id, vector: Float32Array.from(output.data as Float32Array) }),
      (err: unknown) => reply({ type: 'error', id, message: messageOf(err) })
    );
  });
  reply({ type: 'ready' });
} catch (err) {
  process.send?.({ type: 'failed', message: messageOf(err) } satisfies ModelReply, () =>
    process.exit(1)
  );
}
