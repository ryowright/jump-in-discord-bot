import { describe, expect, it } from 'vitest';
import { settings } from '../src/config/settings.js';
import { groupChecks, splitIntoBatches } from '../src/core/batches.js';
import type { ChatMessage } from '../src/core/chat-message.js';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const message = (index: number, text = 'hello', sentAt = index * MINUTE, channelId = 'general'): ChatMessage => ({
  id: `${channelId}-${index}`,
  channelId,
  authorId: `user-${index % 3}`,
  sentAt,
  text,
  mentionedUserIds: [],
  reactionCount: 0,
});
const chat = (count: number, text?: string) => Array.from({ length: count }, (_, index) => message(index, text));
const numbers = (messages: ChatMessage[]) => messages.map(({ id }) => Number(id.split('-')[1]));

describe('splitIntoBatches', () => {
  const sizes = (messages: ChatMessage[]) => splitIntoBatches(messages, settings).map(({ length }) => length);

  it('keeps a normal conversation in one part', () => {
    expect(splitIntoBatches(chat(100), settings)).toEqual([chat(100)]);
    expect(splitIntoBatches([], settings)).toEqual([]);
  });

  it('splits a long one into even parts, in order and without gaps', () => {
    expect(sizes(chat(101))).toEqual([50, 51]);
    expect(splitIntoBatches(chat(350), settings).flat()).toEqual(chat(350));
  });

  it('keeps only the newest messages of a huge one', () => {
    const batches = splitIntoBatches(chat(2_000), settings);
    expect(batches.map(({ length }) => length)).toEqual([100, 100, 100, 100, 100]);
    expect(numbers(batches.flat())).toEqual(numbers(chat(2_000).slice(-500)));
  });

  it('limits the amount of text too', () => {
    // 4,000 characters of 3 bytes each
    const batches = splitIntoBatches(chat(60, '語'.repeat(4_000)), settings);
    expect(batches.map(({ length }) => length)).toEqual([4, 4, 4, 4, 4]);
    expect(numbers(batches.flat()).at(-1)).toBe(59);
  });
});

describe('groupChecks', () => {
  const group = (messages: ChatMessage[], ...indexes: number[]) =>
    groupChecks(indexes.flatMap((index) => messages[index] ?? []), new Map([['general', messages]]), settings);

  it('sends 5 messages from before and 40 from after', () => {
    const [batch, ...others] = group(chat(200), 100);
    expect(others).toEqual([]);
    expect(batch?.checkIds).toEqual(['general-100']);
    expect(numbers(batch?.messages ?? [])).toEqual(Array.from({ length: 46 }, (_, index) => 95 + index));
  });

  it('includes answers after a long pause, but not after 3 days', () => {
    const messages = [message(0), message(1, 'late', 2 * DAY), message(2, 'too late', 3 * DAY + 1)];
    expect(numbers(group(messages, 0)[0]?.messages ?? [])).toEqual([0, 1]);
  });

  it('shares a call between nearby messages, without sending any twice', () => {
    const [batch, ...others] = group(chat(200), 100, 110);
    expect(others).toEqual([]);
    expect(batch?.checkIds).toEqual(['general-100', 'general-110']);
    expect(numbers(batch?.messages ?? [])).toEqual(Array.from({ length: 56 }, (_, index) => 95 + index));
  });

  it('starts another call when one is full', () => {
    expect(group(chat(400), 50, 150, 250).map(({ checkIds }) => checkIds.length)).toEqual([2, 1]);
    const many = group(chat(60), ...Array.from({ length: 12 }, (_, index) => index));
    expect(many.map(({ checkIds }) => checkIds.length)).toEqual([10, 2]);
  });

  it('never mixes channels', () => {
    const channels = new Map(['a', 'b'].map((id) => [id, [message(0, 'hi', 0, id), message(1, 'hi', 1, id)]]));
    const batches = groupChecks([...channels.values()].flatMap(([first]) => first ?? []), channels, settings);
    expect(batches.map(({ channelId, messages }) => [channelId, new Set(messages.map((m) => m.channelId)).size])).toEqual([['a', 1], ['b', 1]]);
  });

  it('skips long messages that do not fit, but keeps the checked one and the rest', () => {
    const messages = [message(0), ...Array.from({ length: 10 }, (_, index) => message(index + 1, '語'.repeat(4_000))), message(11, 'answer')];
    const [batch] = group(messages, 0);
    expect(numbers(batch?.messages ?? [])).toEqual([0, 1, 2, 3, 4, 11]);
    expect(batch?.incompleteIds).toEqual(['general-0']);
    expect(group(chat(60), 0)[0]?.incompleteIds).toEqual([]);
  });
});
