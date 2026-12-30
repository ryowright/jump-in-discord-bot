import type { ChatMessage, JoinDate } from './chat-message.js';
import { splitConversations } from './conversations.js';
import { countWords } from './message-text.js';
import { countPoints, halveHourly, type Points } from './score.js';
import { findUnanswered, type UnansweredMessage, type UnansweredOptions } from './unanswered.js';

export interface ChannelMessages {
  channelId: string;
  /** Oldest first */
  messages: ChatMessage[];
  /** True when older messages may be missing */
  stoppedEarly: boolean;
}

export interface RankedConversation {
  channelId: string;
  /** Oldest first */
  messages: ChatMessage[];
  /** True when its first messages may not have been read, so its points may be too low */
  mayStartEarlier: boolean;
  points: Points;
  /** Points halved for every hour since the last message */
  score: number;
}

export interface Candidates {
  /** Most points first, no matter how long ago, so the best of the week beats the latest */
  conversations: RankedConversation[];
  /** Newcomers' messages that may have been ignored */
  newcomers: UnansweredMessage[];
  /** Other people's questions that may be unanswered */
  questions: UnansweredMessage[];
}

export interface CandidateOptions extends UnansweredOptions {
  conversationGapMs: number;
  conversationRevivalMs: number;
  scoredMessagesPerPerson: number;
  substanceWords: number;
  peopleWithSubstance: number;
}

/** Narrows a server's messages to the ones worth a closer look. The result holds message text. */
export function findCandidates(
  channels: readonly ChannelMessages[],
  joinDates: ReadonlyMap<string, JoinDate>,
  options: CandidateOptions,
): Candidates {
  const authors = new Map(channels.flatMap(({ messages }) => messages.map(({ id, authorId }) => [id, authorId])));
  const conversations = channels.flatMap(({ channelId, messages, stoppedEarly }) =>
    splitConversations(messages, options).map((conversation): RankedConversation => {
      const points = countPoints(conversation, { ...options, authorOf: (id) => authors.get(id) });
      return {
        channelId,
        messages: conversation,
        mayStartEarlier: stoppedEarly && conversation[0] === messages[0],
        points,
        score: halveHourly(points.total, lastMessageAt(conversation), options.now),
      };
    }),
  );
  return {
    conversations: conversations
      .filter(({ messages }) => hasSubstance(messages, options))
      .sort((a, b) => b.points.total - a.points.total || lastMessageAt(b.messages) - lastMessageAt(a.messages)),
    ...findUnanswered(
      conversations.map(({ messages }) => messages),
      joinDates,
      options,
    ),
  };
}

/** Leaves out bursts of memes and one-word reactions, and people talking to themselves. */
export function hasSubstance(
  messages: readonly ChatMessage[],
  options: { substanceWords: number; peopleWithSubstance: number },
): boolean {
  const substantial = messages.filter(({ text }) => countWords(text) >= options.substanceWords);
  return new Set(substantial.map(({ authorId }) => authorId)).size >= options.peopleWithSubstance;
}

function lastMessageAt(messages: ChatMessage[]) {
  return messages.at(-1)?.sentAt ?? 0;
}
