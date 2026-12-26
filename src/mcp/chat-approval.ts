/**
 * Lets the user decide in the chat, without opening the approval page.
 *
 * The answer always comes from the program that shows the chat, never from the AI. An AI can be misled
 * by a website or a document, and would then approve what that wants. There are two ways:
 *
 * - A card with buttons (MCP Apps). The buttons call a tool that only the card may use. In case a
 *   program offers that tool to the AI too, it needs a key that only the card gets.
 * - A dialog of the program (MCP elicitation).
 *
 * Programs with neither get a link to the approval page.
 */

import { randomUUID } from 'node:crypto';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { applyChoice, getReview, type Outcome, type Review } from '../core/reviews.js';
import type { SavedItem } from '../core/types.js';
import { InvalidInputError, type Vault } from '../core/vault.js';

export const CARD_URI = 'ui://omnimemory/card.html';
export const CARD_TYPE = 'text/html;profile=mcp-app';
export const DECIDE_TOOL = 'omnimemory_decide';
/** Where the card finds its data. Programs do not show this part of a result to the AI. */
export const CARD_META = 'omnimemory/card';
const UI_EXTENSION = 'io.modelcontextprotocol/ui';
/** Shorter than programs wait for a tool. After that, the user finds it on the approval page. */
const DIALOG_WAIT_MS = 50_000;

/** What the card shows. */
export type CardData =
  | { state: 'waiting'; key: string; review: Review; url: string | null }
  | { state: 'saved'; key: string; item: SavedItem }
  | { state: 'done'; text: string };

export type Decision =
  | Exclude<Outcome, { status: 'gone' }>
  | { status: 'waiting'; where: 'card'; card: CardData }
  | { status: 'waiting'; where: 'page' };

export class ChatApproval {
  /** Keys of the cards that this process has shown, by the id of what they are about. */
  private readonly keys = new Map<string, string>();
  /** What was saved without asking, by this process. The assistant may take that back. */
  private readonly savedNow = new Set<string>();

  constructor(
    private readonly server: Server,
    private readonly vault: Vault,
    private readonly pageUrl: () => string | null
  ) {}

  canShowCards(): boolean {
    const extension = this.server.getClientCapabilities()?.extensions?.[UI_EXTENSION] as
      | { mimeTypes?: string[] }
      | undefined;
    return extension?.mimeTypes?.includes(CARD_TYPE) ?? false;
  }

  private canAsk(): boolean {
    const elicitation = this.server.getClientCapabilities()?.elicitation;
    // Older programs send an empty object, which means forms.
    return Boolean(elicitation && (elicitation.form || !elicitation.url));
  }

  /** Whether the user sees similar older facts together with the question. */
  asksInChat(): boolean {
    return this.canShowCards() || this.canAsk();
  }

  /** Ask the user about something that waits, in the best way that the program has. */
  async ask(id: string, signal?: AbortSignal): Promise<Decision> {
    if (this.canShowCards()) {
      const review = await getReview(this.vault, id);
      if (!review) return { status: 'waiting', where: 'page' };
      return { status: 'waiting', where: 'card', card: this.waitingCard(review) };
    }
    if (!this.canAsk()) return { status: 'waiting', where: 'page' };

    const review = await getReview(this.vault, id);
    if (!review) return { status: 'waiting', where: 'page' };
    try {
      const { action, content } = await this.server.elicitInput(
        {
          mode: 'form',
          message: this.dialogText(review),
          requestedSchema: {
            type: 'object',
            properties: {
              decision: {
                type: 'string',
                title: 'Your decision',
                enum: review.choices.map(({ label }) => label),
              },
            },
            required: ['decision'],
          },
        },
        { signal, timeout: DIALOG_WAIT_MS }
      );
      const choice =
        action === 'decline'
          ? review.choices[review.choices.length - 1]
          : review.choices.find(({ label }) => action === 'accept' && label === content?.decision);
      if (!choice) return { status: 'waiting', where: 'page' };
      const outcome = applyChoice(this.vault, id, choice.id);
      return outcome.status === 'gone' ? { status: 'waiting', where: 'page' } : outcome;
    } catch (err) {
      // No answer in time, or the program cannot show dialogs right now. It still waits.
      console.error('ℹ️  Not decided in the chat:', (err as Error).message);
      return { status: 'waiting', where: 'page' };
    }
  }

  private dialogText({ question, lines, details, preview, isFile }: Review): string {
    const url = this.pageUrl();
    const readIt = isFile && url ? [`Read it first: ${url}`] : preview ? [`“${preview}”`] : [];
    return [question, '', ...lines, '', ...details, ...readIt].join('\n').trim();
  }

  private newKey(id: string): string {
    const key = randomUUID();
    this.keys.set(id, key);
    return key;
  }

  /**
   * The text of a file is left out. It would pass through the assistant's program, and the user may
   * reject the file for that very reason. The card has a button to read it on the approval page.
   */
  private waitingCard({ preview, ...review }: Review): CardData {
    if (preview && !review.isFile) review.details = [...review.details, `“${preview}”`];
    return { state: 'waiting', key: this.newKey(review.id), review, url: this.pageUrl() };
  }

  /** Remember that this was saved without asking, and offer to undo it. */
  savedWithoutAsking(id: string): CardData {
    this.savedNow.add(id);
    return this.savedCard(id);
  }

  private savedCard(id: string): CardData {
    const item = this.vault.describe(id);
    if (!item) return { state: 'done', text: 'This is no longer saved.' };
    return { state: 'saved', key: this.newKey(id), item };
  }

  /** Take back what this assistant saved without asking a moment ago. Nothing else. */
  undoOwn(ids: string[]): boolean {
    if (ids.length === 0 || !ids.every((id) => this.savedNow.has(id))) return false;
    for (const id of ids) {
      this.vault.undo(id);
      this.savedNow.delete(id);
    }
    return true;
  }

  /** A button on a card was pressed. */
  async pressed(args: Record<string, unknown> | undefined): Promise<CardData> {
    const { id, key, choice, value } = args ?? {};
    if (typeof id !== 'string' || typeof choice !== 'string') {
      throw new InvalidInputError('id and choice are required');
    }
    if (typeof key !== 'string' || this.keys.get(id) !== key) {
      throw new InvalidInputError('This card is from an earlier session. Use the approval page.');
    }
    this.keys.delete(id);
    if (choice === 'undo') {
      this.savedNow.delete(id);
      const undone = this.vault.undo(id);
      return { state: 'done', text: undone ? 'Undone.' : 'It was gone already.' };
    }
    try {
      const text = typeof value === 'string' ? value : undefined;
      const outcome = applyChoice(this.vault, id, choice, text);
      switch (outcome.status) {
        case 'saved':
          return this.savedCard(outcome.id);
        case 'rejected':
          return { state: 'done', text: 'Nothing was changed.' };
        case 'deleted':
          return { state: 'done', text: 'Deleted.' };
        case 'gone':
          return { state: 'done', text: 'This was decided already.' };
      }
    } catch (err) {
      // For example an empty text. The user can try again with the same card.
      this.keys.set(id, key);
      throw err;
    }
  }
}
