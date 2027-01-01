import type { ChatMessage, JoinDate } from './chat-message.js';
import { countWords, looksLikeQuestion } from './message-text.js';

export interface UnansweredMessage {
  message: ChatMessage;
  /**
   * Other people who wrote later in the same conversation. One of them may have answered without
   * the reply button, and so may someone who wrote after a long pause.
   */
  peopleAfter: number;
}

export interface UnansweredOptions {
  now: number;
  newcomerMs: number;
  newcomerWaitMs: number;
  questionWaitMs: number;
  questionWords: number;
  unansweredPerPerson: number;
}

/**
 * Finds newcomers' messages and questions that nobody replied to, and whose author nobody mentioned
 * afterward. These are only possible misses: someone may have answered in another way, and the
 * message may not want an answer. A newcomer's question is only listed under newcomers.
 */
export function findUnanswered(
  conversations: readonly (readonly ChatMessage[])[],
  joinDates: ReadonlyMap<string, JoinDate>,
  options: UnansweredOptions,
): { newcomers: UnansweredMessage[]; questions: UnansweredMessage[] } {
  const { now, newcomerMs, newcomerWaitMs, questionWaitMs, questionWords, unansweredPerPerson } = options;
  const messages = conversations.flat();
  const isAnswered = findAnswers(messages);

  // Someone who wrote before their join date left and came back, so they aren't new.
  const returned = new Set(
    messages.filter(({ authorId, sentAt }) => sentAt < joinedAt(authorId)).map(({ authorId }) => authorId),
  );
  function joinedAt(userId: string) {
    const date = joinDates.get(userId);
    return typeof date === 'number' ? date : -Infinity;
  }
  const isNewcomer = ({ authorId, sentAt }: ChatMessage) =>
    !returned.has(authorId) && sentAt - joinedAt(authorId) <= newcomerMs;

  const newcomers: UnansweredMessage[] = [];
  const questions: UnansweredMessage[] = [];
  for (const conversation of conversations) {
    const speakersAfter = new Set<string>();
    for (const message of conversation.toReversed()) {
      const { authorId, sentAt, text } = message;
      const peopleAfter = speakersAfter.size - (speakersAfter.has(authorId) ? 1 : 0);
      speakersAfter.add(authorId);
      if (isAnswered(message)) continue;
      if (isNewcomer(message)) {
        if (now - sentAt >= newcomerWaitMs && countWords(text) > 0) newcomers.push({ message, peopleAfter });
      } else if (
        joinDates.get(authorId) !== 'left' &&
        now - sentAt >= questionWaitMs &&
        looksLikeQuestion(text) &&
        countWords(text) >= questionWords
      ) {
        questions.push({ message, peopleAfter });
      }
    }
  }

  // From each newcomer, keep questions and then their first messages, which are often introductions.
  newcomers.sort(
    (a, b) =>
      Number(looksLikeQuestion(b.message.text)) - Number(looksLikeQuestion(a.message.text)) ||
      a.message.sentAt - b.message.sentAt,
  );
  return {
    newcomers: limitPerPerson(newcomers, unansweredPerPerson).sort(mostLikelyMissedFirst),
    questions: limitPerPerson(questions.sort(mostLikelyMissedFirst), unansweredPerPerson),
  };
}

/**
 * Lists the people whose join dates matter: those with a message that may have gone unanswered.
 * There may not be time to look up everyone, so those who wrote least come first. Newcomers who got
 * no answer rarely write much. After that, the most recent come first.
 */
export function findPeopleToLookUp(
  messages: readonly ChatMessage[],
  { now, newcomerWaitMs }: Pick<UnansweredOptions, 'now' | 'newcomerWaitMs'>,
): string[] {
  const isAnswered = findAnswers(messages);
  const written = new Map<string, number>();
  const lastUnanswered = new Map<string, number>();
  for (const message of messages) {
    const { authorId, sentAt, text } = message;
    written.set(authorId, (written.get(authorId) ?? 0) + 1);
    if (now - sentAt < newcomerWaitMs || isAnswered(message) || countWords(text) === 0) continue;
    lastUnanswered.set(authorId, Math.max(sentAt, lastUnanswered.get(authorId) ?? 0));
  }
  return [...lastUnanswered]
    .sort(([a, aSentAt], [b, bSentAt]) => (written.get(a) ?? 0) - (written.get(b) ?? 0) || bSentAt - aSentAt)
    .map(([userId]) => userId);
}

/**
 * Counts replies to a message and later mentions of its author, in any channel, by anyone else. A
 * thread counts too: the bot doesn't read threads, so someone may have answered there.
 */
function findAnswers(messages: readonly ChatMessage[]): (message: ChatMessage) => boolean {
  const authors = new Map(messages.map(({ id, authorId }) => [id, authorId]));
  const repliedTo = new Set<string>();
  const lastMention = new Map<string, number>();
  for (const { authorId, sentAt, replyToId, mentionedUserIds } of messages) {
    if (replyToId !== undefined && authors.get(replyToId) !== authorId) repliedTo.add(replyToId);
    for (const userId of mentionedUserIds) {
      if (userId !== authorId) lastMention.set(userId, Math.max(sentAt, lastMention.get(userId) ?? 0));
    }
  }
  return ({ id, authorId, sentAt, hasThread }) =>
    hasThread === true || repliedTo.has(id) || (lastMention.get(authorId) ?? 0) > sentAt;
}

/** Messages nobody wrote after come first, then the newest. */
function mostLikelyMissedFirst(a: UnansweredMessage, b: UnansweredMessage) {
  return Number(a.peopleAfter > 0) - Number(b.peopleAfter > 0) || b.message.sentAt - a.message.sentAt;
}

function limitPerPerson(items: UnansweredMessage[], limit: number): UnansweredMessage[] {
  const kept = new Map<string, number>();
  return items.filter(({ message: { authorId } }) => {
    const count = (kept.get(authorId) ?? 0) + 1;
    kept.set(authorId, count);
    return count <= limit;
  });
}
