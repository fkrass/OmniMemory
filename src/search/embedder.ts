/**
 * Turns text into vectors, so facts can be found by meaning.
 *
 * Uses the text part of EmbeddingGemma 2 (Google, Apache 2.0), which runs on this computer.
 * It is downloaded once (about 206 MB); after that no network access is needed.
 */

import { fork, type ChildProcess } from 'node:child_process';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isModelDownloaded, MODEL_DTYPE, MODEL_REVISION } from './model-files.js';
import type { ModelReply } from './model-process.js';

export interface Embedder {
  /** Saved with every vector. Vectors from different models cannot be compared. */
  readonly model: string;
  /**
   * Get ready to embed, waiting at most `waitMs`.
   * Returns null when ready, otherwise the reason it is not.
   */
  prepare(waitMs: number): Promise<string | null>;
  embedQuery(text: string): Promise<Float32Array>;
  embedFact(text: string): Promise<Float32Array>;
  /** A part of a document. The title says what a passage that only has details is about. */
  embedPassage(title: string, text: string): Promise<Float32Array>;
  close(): Promise<void>;
}

/** Stop the model's process, and so free its memory, after this long without use. */
const IDLE_MS = 5 * 60 * 1000;
/** After a failed load, wait this long before trying again. */
const RETRY_MS = 60 * 1000;

const THIS_FILE = fileURLToPath(import.meta.url);
/** Next to this file: .js when built, .ts during development. */
const MODEL_PROCESS = fileURLToPath(
  new URL(`./model-process${extname(THIS_FILE)}`, import.meta.url)
);

interface Waiting {
  resolve(vector: Float32Array): void;
  reject(err: Error): void;
}

export class GemmaEmbedder implements Embedder {
  readonly model = `embeddinggemma-2-${MODEL_DTYPE}@${MODEL_REVISION.slice(0, 8)}`;
  private child: ChildProcess | null = null;
  private ready: Promise<void> | null = null;
  private loaded = false;
  private failure: { message: string; at: number } | null = null;
  private downloadPercent = 0;
  private onProgress?: (percent: number) => void;
  private readonly waiting = new Map<number, Waiting>();
  private nextId = 1;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly modelDir: string,
    private readonly idleMs = IDLE_MS,
    private readonly processPath = MODEL_PROCESS
  ) {}

  isDownloaded(): boolean {
    return isModelDownloaded(this.modelDir);
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  async prepare(waitMs: number): Promise<string | null> {
    if (this.loaded) return null;
    if (this.failure && Date.now() - this.failure.at < RETRY_MS) {
      return `The search model could not be loaded (${this.failure.message}).`;
    }
    const wasDownloaded = this.isDownloaded();
    const ready = this.load().then(
      () => null,
      (err: Error) => `The search model could not be loaded (${err.message}).`
    );
    if (!wasDownloaded) {
      // This takes minutes the first time, so do not keep the caller waiting.
      return `The search model is being downloaded (${this.downloadPercent}%, happens once).`;
    }
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve('The search model is still loading.'), waitMs);
    });
    try {
      return await Promise.race([ready, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Download the model if needed and load it. */
  load(onProgress?: (percent: number) => void): Promise<void> {
    if (onProgress) this.onProgress = onProgress;
    this.ready ??= this.startProcess();
    return this.ready;
  }

  private startProcess(): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = fork(this.processPath, [this.modelDir], {
        serialization: 'advanced',
        // Our stdout belongs to the MCP protocol, so the model's output goes to stderr.
        stdio: ['ignore', 2, 2, 'ipc'],
      });
      this.child = child;

      const stopped = (message: string) => {
        reject(new Error(message));
        // Closed on purpose, or already replaced by a new process.
        if (this.child !== child) return;
        this.child = null;
        this.ready = null;
        if (!this.loaded) {
          this.failure = { message, at: Date.now() };
          console.error('⚠️  Search model unavailable, using keyword search:', message);
        }
        this.loaded = false;
        this.rejectWaiting(message);
      };

      child.on('message', (message: ModelReply) => {
        switch (message.type) {
          case 'progress':
            this.downloadPercent = message.percent;
            this.onProgress?.(message.percent);
            break;
          case 'ready':
            this.loaded = true;
            this.failure = null;
            this.restartIdleTimer();
            resolve();
            break;
          case 'failed':
            stopped(message.message);
            break;
          case 'vector':
            this.take(message.id)?.resolve(message.vector);
            break;
          case 'error':
            this.take(message.id)?.reject(new Error(message.message));
            break;
        }
      });
      child.on('error', (err) => stopped(err.message));
      child.on('exit', (code, signal) => stopped(`the model stopped (${signal ?? code})`));
    });
  }

  private take(id: number): Waiting | undefined {
    const entry = this.waiting.get(id);
    this.waiting.delete(id);
    this.restartIdleTimer();
    return entry;
  }

  private rejectWaiting(message: string): void {
    const entries = [...this.waiting.values()];
    this.waiting.clear();
    for (const { reject } of entries) reject(new Error(message));
  }

  // The model was trained with these prefixes, see its model card.
  embedQuery(text: string): Promise<Float32Array> {
    return this.embed(`task: search result | query: ${text}`);
  }

  embedFact(text: string): Promise<Float32Array> {
    return this.embed(`title: none | text: ${text}`);
  }

  embedPassage(title: string, text: string): Promise<Float32Array> {
    return this.embed(`title: ${title} | text: ${text}`);
  }

  private async embed(text: string): Promise<Float32Array> {
    await this.load();
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      this.child?.send({ id, text }, (err) => {
        if (err) this.take(id)?.reject(err);
      });
    });
  }

  private restartIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.waiting.size === 0) void this.close();
      else this.restartIdleTimer();
    }, this.idleMs);
    // Waiting to stop the model must not keep the program running.
    this.idleTimer.unref();
  }

  async close(): Promise<void> {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const child = this.child;
    this.child = null;
    this.ready = null;
    this.loaded = false;
    this.rejectWaiting('the search model was closed');
    if (!child || child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await exited;
  }
}
