/**
 * Which search model is used, and where its files are.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const MODEL_ID = 'onnx-community/embeddinggemma-2-ONNX';
/** Pinned, so an update to the model files cannot change results or code unnoticed. */
export const MODEL_REVISION = 'daa72c51243991dfcaf9f9137d2c573d8f7790c0';
/** Smaller 4-bit version of the weights. */
export const MODEL_DTYPE = 'q4';

const FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  `onnx/model_${MODEL_DTYPE}.onnx`,
  `onnx/model_${MODEL_DTYPE}.onnx_data`,
];

/** Total size of these files, for the download progress. */
export const MODEL_BYTES = 206_696_682;

/** The folder with the files of the model. */
export function getModelFolder(modelDir: string): string {
  return join(modelDir, MODEL_ID, MODEL_REVISION);
}

/** Whether all model files are on this computer. Files only appear here once complete. */
export function isModelDownloaded(modelDir: string): boolean {
  return FILES.every((file) => existsSync(join(getModelFolder(modelDir), file)));
}
