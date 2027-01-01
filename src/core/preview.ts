import type { Candidates } from './candidates.js';
import type { ChatMessage } from './chat-message.js';
import type { Link, Opening } from './link.js';

export interface CheckedMessage {
  message: ChatMessage;
  /** Null when the AI didn't write a usable one */
  summary: string | null;
  answered: boolean;
  wantsResponse: boolean;
  safeToShow: boolean;
}

export interface CheckedConversation {
  channelId: string;
  /** Oldest first */
  messages: ChatMessage[];
  summary: string | null;
  opening: Opening | null;
  safeToShow: boolean;
  link: Link | undefined;
}

export interface PreviewPick {
  kind: 'newcomer' | 'question' | 'conversation';
  channelId: string;
  /** Oldest first. Only one for a newcomer or a question */
  messages: ChatMessage[];
  /** Only a newcomer or a question can be without one */
  summary: string | null;
  opening: Opening | null;
  link: Link;
}

/**
 * Picks what an owner most likely missed: newcomers, then questions, then conversations. The limits
 * for the first two leave room for a conversation. If there is still room after that, more of them
 * fit. Each list must have the best first.
 */
export function pickPreviewItems(
  found: {
    newcomers: readonly CheckedMessage[];
    questions: readonly CheckedMessage[];
    conversations: readonly CheckedConversation[];
  },
  options: { previewItems: number; previewNewcomers: number; previewQuestions: number },
): PreviewPick[] {
  const newcomers = pickMessages(found.newcomers, 'newcomer');
  const questions = pickMessages(found.questions, 'question');
  const conversations = found.conversations.flatMap((conversation): PreviewPick[] => {
    const { channelId, messages, summary, opening, safeToShow, link } = conversation;
    return safeToShow && summary && link
      ? [{ kind: 'conversation', channelId, messages, summary, opening, link }]
      : [];
  });

  const picked: PreviewPick[] = [];
  const shownIds = new Set<string>();
  const take = (picks: PreviewPick[], most: number) => {
    for (const pick of picks) {
      if (most <= 0 || picked.length >= options.previewItems) return;
      // Otherwise one message could show up twice: on its own and in its conversation.
      if (pick.messages.some(({ id }) => shownIds.has(id))) continue;
      pick.messages.forEach(({ id }) => shownIds.add(id));
      picked.push(pick);
      most -= 1;
    }
  };
  take(newcomers, options.previewNewcomers);
  take(questions, options.previewQuestions);
  take(conversations, options.previewItems);
  take(newcomers, options.previewItems);
  take(questions, options.previewItems);

  const order = ['newcomer', 'question', 'conversation'];
  return picked.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/**
 * Keeps those nobody answered, one per person. One without a summary still counts, or a missed person
 * would disappear without a word, but goes after the others.
 */
function pickMessages(checked: readonly CheckedMessage[], kind: 'newcomer' | 'question'): PreviewPick[] {
  const authors = new Set<string>();
  const sorted = checked.toSorted((a, b) => Number(a.summary === null) - Number(b.summary === null));
  return sorted.flatMap(({ message, summary, answered, wantsResponse, safeToShow }): PreviewPick[] => {
    if (!safeToShow || answered || !wantsResponse || authors.has(message.authorId)) return [];
    authors.add(message.authorId);
    const link = { messageId: message.id, type: kind === 'question' ? 'question' : 'none' } as const;
    return [{ kind, channelId: message.channelId, messages: [message], summary, opening: null, link }];
  });
}

/** Leaves out what was already sent to the AI, so nothing is paid for twice. */
export function leaveOutChecked(
  candidates: Candidates,
  checked: Candidates,
  options: { aiConversations: number; aiChecksPerList: number },
): Candidates {
  const lists = [checked.newcomers, checked.questions].map((list) => list.slice(0, options.aiChecksPerList));
  const messageIds = new Set(lists.flat().map(({ message }) => message.id));
  const conversationIds = new Set(
    checked.conversations.slice(0, options.aiConversations).flatMap(({ messages }) => messages.map(({ id }) => id)),
  );
  return {
    newcomers: candidates.newcomers.filter(({ message }) => !messageIds.has(message.id)),
    questions: candidates.questions.filter(({ message }) => !messageIds.has(message.id)),
    conversations: candidates.conversations.filter(({ messages }) => !messages.some(({ id }) => conversationIds.has(id))),
  };
}
