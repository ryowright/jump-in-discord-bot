import type { ChatMessage } from './chat-message.js';

const HOUR_MS = 60 * 60 * 1000;

export interface Points {
  people: number;
  speakerChanges: number;
  repliesAndReactions: number;
  total: number;
}

/**
 * Scores a conversation, oldest message first. Each person's messages after their first few earn
 * nothing, so nobody can push a conversation up alone. Replies to yourself earn nothing either.
 */
export function countPoints(
  messages: readonly ChatMessage[],
  options: { scoredMessagesPerPerson: number; authorOf: (messageId: string) => string | undefined },
): Points {
  const { scoredMessagesPerPerson, authorOf } = options;
  const messagesBy = new Map<string, number>();
  let speakerChanges = 0;
  let repliesAndReactions = 0;
  let speaker: string | undefined;

  for (const { authorId, replyToId, reactionCount } of messages) {
    const count = (messagesBy.get(authorId) ?? 0) + 1;
    messagesBy.set(authorId, count);
    if (count > scoredMessagesPerPerson) continue;
    if (speaker !== undefined && speaker !== authorId) speakerChanges++;
    speaker = authorId;
    if (replyToId !== undefined && authorOf(replyToId) !== authorId) repliesAndReactions++;
    repliesAndReactions += reactionCount;
  }

  const people = messagesBy.size;
  return { people, speakerChanges, repliesAndReactions, total: 3 * people + 2 * speakerChanges + repliesAndReactions };
}

/** Halves points for every hour since the last message, a little at a time. */
export function halveHourly(points: number, lastMessageAt: number, now: number): number {
  return points * 0.5 ** (Math.max(now - lastMessageAt, 0) / HOUR_MS);
}
