import { describe, expect, it } from 'vitest';
import { countWords, looksLikeQuestion } from '../src/core/message-text.js';

describe('countWords', () => {
  it.each([
    ['My cat sat on the keyboard', 6],
    ['', 0],
    ['😂😂 !!', 0],
    ['<:pog:123456789012345678> <a:dance:123456789012345678>', 0],
    ['<@123456789012345678> <#123456789012345678> hi', 1],
    ['https://example.com/some/long/path?with=words', 0],
  ])('counts %j as %i', (text, count) => {
    expect(countWords(text)).toBe(count);
  });

  it('counts words in languages without spaces', () => {
    expect(countWords('新しいパッチでサポートが壊れた')).toBeGreaterThanOrEqual(4);
  });
});

describe('looksLikeQuestion', () => {
  it.each([
    'Best pizza topping?',
    'おすすめのピザは？',
    'anyone know when the event starts',
    'Hey guys how do I join the event',
    "I'm new. where can I find the rules",
    'does anybody have the link',
    'any tips for the last boss',
    'wondering if this still works',
    'is it this one https://example.com/page?',
    'seen https://example.com/page?',
  ])('says yes to %j', (text) => {
    expect(looksLikeQuestion(text)).toBe(true);
  });

  it.each([
    'I baked bread this morning',
    'https://example.com/watch?v=123',
    '`a ? b : c`',
    'Somehow this is fine',
    'What a game',
    '',
  ])('says no to %j', (text) => {
    expect(looksLikeQuestion(text)).toBe(false);
  });
});
