/**
 * Model Adapter Registry
 * Maps model IDs to adapters for context translation
 */

import type { ModelAdapter } from './base-adapter.js';
import { ClaudeAdapter } from './claude-adapter.js';
import { GeminiAdapter } from './gemini-adapter.js';
import { OpenAIAdapter } from './openai-adapter.js';

const adapters = new Map<string, ModelAdapter>([
  ['claude', new ClaudeAdapter()],
  ['claude-3', new ClaudeAdapter()],
  ['claude-3-5-sonnet', new ClaudeAdapter()],
  ['claude-3-opus', new ClaudeAdapter()],
  ['gemini', new GeminiAdapter()],
  ['gemini-1.5', new GeminiAdapter()],
  ['gemini-pro', new GeminiAdapter()],
  ['gpt-4', new OpenAIAdapter()],
  ['gpt-4o', new OpenAIAdapter()],
  ['gpt-3.5-turbo', new OpenAIAdapter()],
  ['openai', new OpenAIAdapter()],
]);

/**
 * Get adapter for a model ID, or default to neutral format
 */
export function getAdapter(modelId: string): ModelAdapter | undefined {
  const normalized = modelId.toLowerCase().trim();
  const exact = adapters.get(normalized);
  if (exact) return exact;
  // New model versions appear all the time ("claude-opus-5"), so fall back to the family.
  const family = ['claude', 'gemini', 'gpt'].find((name) => normalized.startsWith(name));
  return family ? adapters.get(family === 'gpt' ? 'openai' : family) : undefined;
}

/**
 * Register a custom adapter
 */
export function registerAdapter(modelId: string, adapter: ModelAdapter): void {
  adapters.set(modelId.toLowerCase(), adapter);
}

/**
 * Get all registered model IDs
 */
export function getRegisteredModelIds(): string[] {
  return Array.from(adapters.keys());
}
