/**
 * Load HTML view files at startup and cache them.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VIEWS_DIR = dirname(fileURLToPath(import.meta.url));

function load(name: string): string {
  return readFileSync(join(VIEWS_DIR, name), 'utf-8');
}

export const APPROVAL_UI_HTML = load('approve.html');
export const DASHBOARD_UI_HTML = load('dashboard.html');
/** Shown by assistants in the chat, see src/mcp/chat-approval.ts. */
export const CARD_HTML = load('card.html');
