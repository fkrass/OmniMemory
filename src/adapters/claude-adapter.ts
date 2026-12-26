/**
 * Claude Adapter
 * Translates OmniMemory knowledge graph to Claude's preferred format:
 * concise, structured bullet-style facts
 */

import { ModelAdapter } from './base-adapter.js';
import type { Memory } from '../core/types.js';
import { randomUUID } from 'crypto';

export class ClaudeAdapter extends ModelAdapter {
  modelId = 'claude';

  translate(memories: Memory[]): string {
    if (memories.length === 0) return 'No stored context.';
    const lines = memories.map((m) => {
      const conf = m.confidence >= 0.9 ? '' : ` (confidence: ${Math.round(m.confidence * 100)}%)`;
      return `- ${m.entity} ${m.relationship} ${m.value}${conf}`;
    });
    return `Stored context about the user:\n${lines.join('\n')}`;
  }

  parse(modelOutput: string): Memory[] {
    const memories: Memory[] = [];
    const now = new Date();
    // Match lines like "- Entity relationship value" or "* Entity relationship value"
    const lineRegex =
      /^[\s]*[-*]\s+(.+?)\s+(prefers|works_on|lives_in|has|is|knows|allergic_to|likes|dislikes|wants|needs)\s+(.+)$/i;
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
            source: 'claude',
            timestamp: now,
          });
        }
      }
    }
    return memories;
  }
}
