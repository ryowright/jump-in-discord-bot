import type { ChatMessage } from './chat-message.js';

/**
 * Splits one channel's messages into conversations at every long pause. A reply joins the
 * conversation it answers, even an earlier one, while the chat around it stays where it was.
 * Two topics at the same time can't be told apart here. Takes and returns the oldest first.
 */
export function splitConversations(
  messages: readonly ChatMessage[],
  options: { conversationGapMs: number; conversationRevivalMs: number },
): ChatMessage[][] {
  const { conversationGapMs, conversationRevivalMs } = options;
  const conversations: ChatMessage[][] = [];
  const conversationOf = new Map<string, ChatMessage[]>();
  /** Where messages go when they aren't a reply */
  let current: ChatMessage[] | undefined;
  /** Where the last message went. Differs from `current` after a reply to an earlier conversation. */
  let latest: ChatMessage[] | undefined;

  for (const message of messages) {
    const quietFor = (conversation: ChatMessage[]) => message.sentAt - (conversation.at(-1)?.sentAt ?? 0);
    const isActive = (conversation?: ChatMessage[]) =>
      conversation !== undefined && quietFor(conversation) < conversationGapMs;

    const answered = message.replyToId === undefined ? undefined : conversationOf.get(message.replyToId);
    let conversation: ChatMessage[];
    if (answered && quietFor(answered) < conversationRevivalMs) {
      conversation = answered;
      if (!isActive(current)) current = conversation;
    } else {
      const active = [current, latest].find(isActive);
      conversation = active ?? [];
      if (!active) conversations.push(conversation);
      current = conversation;
    }
    conversation.push(message);
    conversationOf.set(message.id, conversation);
    latest = conversation;
  }
  return conversations;
}
