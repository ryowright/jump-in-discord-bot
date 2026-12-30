import type { ChatMessage } from './chat-message.js';
import { countWords } from './message-text.js';

export const openingTypes = ['question', 'opinion', 'shared_experience', 'showcase', 'invite', 'none'] as const;
export type OpeningType = (typeof openingTypes)[number];

/** The message that makes it easiest for someone new to join in */
export interface Opening {
  messageId: string;
  type: Exclude<OpeningType, 'none'>;
}

export interface Link {
  messageId: string;
  /** Sets the button's text. "none" unless the link goes to the opening */
  type: OpeningType;
}

/**
 * Picks the message to send people to, oldest message first. Returns nothing for a conversation
 * that must not be shown.
 */
export function chooseLink(
  conversation: { messages: readonly ChatMessage[]; opening: Opening | null; safeToShow: boolean },
  options: { openingExpiresAfter: number; substanceWords: number },
): Link | undefined {
  const { messages, opening, safeToShow } = conversation;
  if (!safeToShow) return undefined;

  const openingAt = messages.findIndex(({ id }) => id === opening?.messageId);
  if (opening && openingAt >= 0 && messages.length - 1 - openingAt < options.openingExpiresAfter) return opening;

  const latest = messages.findLast(({ text }) => countWords(text) >= options.substanceWords) ?? messages.at(-1);
  return latest && { messageId: latest.id, type: 'none' };
}
