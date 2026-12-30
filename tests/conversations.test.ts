import { describe, expect, it } from 'vitest';
import { settings } from '../src/config/settings.js';
import type { ChatMessage } from '../src/core/chat-message.js';
import { splitConversations } from '../src/core/conversations.js';

const HOUR = 60;
const DAY = 24 * HOUR;

/** A message with its ID, the minute it was sent and the message it replies to */
const message = (id: string, minute: number, replyToId?: string): ChatMessage => ({
  id,
  channelId: 'general',
  authorId: 'ana',
  sentAt: 1e12 + minute * 60_000,
  text: 'text',
  ...(replyToId && { replyToId }),
  mentionedUserIds: [],
  reactionCount: 0,
});

/** The message IDs of each conversation, such as ['ab', 'c'] */
const split = (...messages: ChatMessage[]) =>
  splitConversations(messages, settings).map((conversation) => conversation.map(({ id }) => id).join(''));

describe('splitConversations', () => {
  it('returns nothing for an empty channel', () => {
    expect(split()).toEqual([]);
  });

  it('starts a new conversation after 10 quiet minutes', () => {
    expect(split(message('a', 0), message('b', 9.9), message('c', 19.9))).toEqual(['ab', 'c']);
  });

  it('keeps a late reply with what it answers', () => {
    expect(split(message('a', 0), message('b', 5 * HOUR, 'a'))).toEqual(['ab']);
  });

  it('keeps messages after a late reply with it, even without the reply button', () => {
    expect(split(message('a', 0), message('b', 5 * HOUR, 'a'), message('c', 5 * HOUR + 3))).toEqual(['abc']);
  });

  it('leaves the current chat alone when someone replies to an earlier one', () => {
    const messages = [message('a', 0), message('b', 60), message('c', 61, 'a'), message('d', 62), message('e', 63, 'a')];
    expect(split(...messages)).toEqual(['ace', 'bd']);
  });

  it('follows the earlier chat once the current one has gone quiet', () => {
    expect(split(message('a', 0), message('b', 60), message('c', 68, 'a'), message('d', 72))).toEqual(['acd', 'b']);
  });

  it('groups a reply by time when the earlier chat has been quiet for 3 days', () => {
    expect(split(message('a', 0), message('b', 3 * DAY - 1, 'a'))).toEqual(['ab']);
    expect(split(message('a', 0), message('b', 3 * DAY, 'a'))).toEqual(['a', 'b']);
    expect(split(message('a', 0), message('b', 4 * DAY), message('c', 4 * DAY + 1, 'a'))).toEqual(['a', 'bc']);
  });

  it('groups a reply by time when the message it answers was not read', () => {
    expect(split(message('a', 0), message('b', 1, 'deleted'), message('c', 60, 'deleted'))).toEqual(['ab', 'c']);
  });
});
