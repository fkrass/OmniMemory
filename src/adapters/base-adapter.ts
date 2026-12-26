/**
 * Base Adapter for Model-Specific Translations
 * Each AI model gets its own adapter to translate the knowledge graph
 * into its preferred prompting style
 */

import type { Memory } from '../core/types.js';

export abstract class ModelAdapter {
  abstract modelId: string;

  /**
   * Translate memories into model-specific context format
   */
  abstract translate(memories: Memory[]): string;

  /**
   * Parse model-specific output back into standardized memory format
   */
  abstract parse(modelOutput: string): Memory[];
}
