/**
 * OpenAI Adapter
 * Translates OmniMemory to GPT-friendly format:
 * natural sentence-style facts
 */

import { ModelAdapter } from './base-adapter.js';
import type { Memory } from '../core/types.js';
import { randomUUID } from 'crypto';

export class OpenAIAdapter extends ModelAdapter {
  modelId = 'openai';

  translate(memories: Memory[]): string {
    if (memories.length === 0) return 'No user context available.';
    const lines = memories.map((m) => {
      const sentence = `${m.entity} ${m.relationship} ${m.value}.`;
      return m.confidence < 0.9
        ? `${sentence} (confidence: ${Math.round(m.confidence * 100)}%)`
        : sentence;
    });
    return `Context about the user:\n${lines.join('\n')}`;
  }

  parse(modelOutput: string): Memory[] {
    const memories: Memory[] = [];
    const now = new Date();
    // Match sentences like "User prefers X." or "User works_on Y."
    const sentenceRegex =
      /([A-Za-z0-9_]+)\s+(prefers|works_on|lives_in|has|is|knows|allergic_to|likes|dislikes|wants|needs)\s+(.+?)(?:\s*\(confidence:\s*(\d+)%\))?\.?$/im;
    const chunks = modelOutput.split(/\n/).filter((l) => l.trim());
    for (const chunk of chunks) {
      const match = chunk.trim().match(sentenceRegex);
      if (match) {
        const [, entity, relationship, value, confPct] = match;
        if (entity && relationship && value) {
          const confidence = confPct ? parseInt(confPct, 10) / 100 : 0.8;
          memories.push({
            id: randomUUID(),
            entity: entity.trim(),
            relationship: relationship.trim().toLowerCase(),
            value: value.trim(),
            confidence: Math.min(1, Math.max(0, confidence)),
            source: 'openai',
            timestamp: now,
          });
        }
      }
    }
    return memories;
  }
}
