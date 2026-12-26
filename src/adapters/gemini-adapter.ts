/**
 * Gemini Adapter
 * Translates OmniMemory to Gemini-friendly format:
 * short key-value style facts
 */

import { ModelAdapter } from './base-adapter.js';
import type { Memory } from '../core/types.js';
import { randomUUID } from 'crypto';

export class GeminiAdapter extends ModelAdapter {
  modelId = 'gemini';

  translate(memories: Memory[]): string {
    if (memories.length === 0) return 'No user context.';
    const lines = memories.map((m) => `${m.entity}.${m.relationship}: ${m.value}`);
    return `User context (Entity.relationship = value):\n${lines.join('\n')}`;
  }

  parse(modelOutput: string): Memory[] {
    const memories: Memory[] = [];
    const now = new Date();
    // Match "Entity.relationship: value" or "Entity.relationship = value"
    const lineRegex = /^([A-Za-z0-9_]+)\.([a-z_]+)\s*[:=]\s*(.+)$/;
    const lines = modelOutput.split(/\n/).filter((l) => l.trim());
    for (const line of lines) {
      const match = line.match(lineRegex);
      if (match) {
        const [, entity, relationship, value] = match;
        if (entity && relationship && value) {
          memories.push({
            id: randomUUID(),
            entity: entity.trim(),
            relationship: relationship.trim().toLowerCase(),
            value: value.trim(),
            confidence: 0.8,
            source: 'gemini',
            timestamp: now,
          });
        }
      }
    }
    return memories;
  }
}
