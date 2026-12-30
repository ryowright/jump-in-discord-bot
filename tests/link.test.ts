import { describe, expect, it } from 'vitest';
import { settings } from '../src/config/settings.js';
import type { ChatMessage } from '../src/core/chat-message.js';
import { chooseLink, type Opening } from '../src/core/link.js';

const LONG = 'a message with enough words';
const chat = (...texts: string[]) =>
  texts.map((text, index): ChatMessage => ({
    id: `${index}`,
    channelId: 'general',
    authorId: `user-${index % 3}`,
    sentAt: index,
    text,
    mentionedUserIds: [],
    reactionCount: 0,
  }));
const repeat = (count: number) => Array.from({ length: count }, () => LONG);
const opening: Opening = { messageId: '0', type: 'question' };
const link = (messages: ChatMessage[], from: Opening | null = opening, safeToShow = true) =>
  chooseLink({ messages, opening: from, safeToShow }, settings);

describe('chooseLink', () => {
  it('gives no link for a conversation that is not safe to show', () => {
    expect(link(chat(LONG, LONG), opening, false)).toBeUndefined();
  });

  it('links to the opening until 20 messages follow it', () => {
    expect(link(chat(...repeat(1 + 19)))).toEqual({ messageId: '0', type: 'question' });
    expect(link(chat(...repeat(1 + 20)))).toEqual({ messageId: '20', type: 'none' });
  });

  it('counts from the opening, not from the start', () => {
    expect(link(chat(...repeat(30)), { messageId: '15', type: 'invite' })).toEqual({ messageId: '15', type: 'invite' });
  });

  it('goes for the latest 4-word message when there is no opening', () => {
    expect(link(chat(LONG, 'just four words here', 'only three words', 'lol'), null)).toEqual({ messageId: '1', type: 'none' });
  });

  it('links to the latest message when none has 4 words', () => {
    expect(link(chat('hi', 'hello', ''), null)).toEqual({ messageId: '2', type: 'none' });
  });

  it('ignores an opening from another conversation', () => {
    expect(link(chat(LONG, LONG), { messageId: '99', type: 'question' })).toEqual({ messageId: '1', type: 'none' });
  });

  it('gives no link when there are no messages', () => {
    expect(link([])).toBeUndefined();
  });
});
