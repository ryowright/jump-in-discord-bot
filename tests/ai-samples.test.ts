import { describe, expect, it } from 'vitest';
import type { Analysis } from '../src/ai/analyze.js';
import { settings } from '../src/config/settings.js';
import { describeSample, gradeSample, prepareSample } from '../src/scripts/ai-sample-report.js';
import { aiSamples, type AiSample } from '../src/scripts/ai-samples.js';

const now = Date.UTC(2026, 0, 15, 12);

describe('the samples for the AI', () => {
  it('has 20, each with its own title', () => {
    expect(new Set(aiSamples.map(({ title }) => title)).size).toBe(20);
  });

  it.each(aiSamples.map((sample) => [sample.title, sample] as const))('%s: reaches the AI', (_, sample) => {
    const { candidates } = prepareSample(sample, now);
    if (sample.conversations) expect(candidates.conversations).toHaveLength(1);
    const checked = [...candidates.newcomers, ...candidates.questions].map(({ message }) => message.id);
    for (const { line } of sample.checks ?? []) expect(checked).toContain(`0-${line}`);
  });

  it('has a start that the long chat has moved past', () => {
    const sample = aiSamples.find(({ title }) => title.includes('moved on'));
    expect(sample?.lines.length).toBeGreaterThan(settings.openingExpiresAfter);
  });
});

describe('gradeSample', () => {
  const sample: AiSample = {
    title: 'test',
    newcomers: ['mia'],
    lines: [
      { from: 'mia', text: 'a message with enough words' },
      { from: 'ben', text: 'a message with enough words' },
    ],
    conversations: { count: 1, safe: true, openings: ['question'], notLinkedTo: [1] },
    checks: [{ line: 0, overlooked: true, safe: true }],
  };
  const { candidates, channels } = prepareSample(sample, now);
  const [message, other] = channels[0]?.messages ?? [];
  if (!message || !other || !candidates.conversations[0]) throw new Error('The sample is empty');
  const right: Analysis = {
    conversations: [
      {
        ...candidates.conversations[0],
        summary: 'A made-up topic',
        opening: { messageId: message.id, type: 'question' },
        safeToShow: true,
        link: { messageId: message.id, type: 'question' },
      },
    ],
    newcomers: [{ message, summary: 'Says hi', answered: false, wantsResponse: true, safeToShow: true }],
    questions: [],
    unsafeIds: new Set<string>(),
    failures: [],
  };
  const conversation = (changes: object): Analysis => ({
    ...right,
    conversations: right.conversations.map((item) => ({ ...item, ...changes })),
  });
  const unsafe: AiSample = { ...sample, conversations: { count: 1, safe: false }, checks: [] };

  it('passes the right answer', () => {
    expect(gradeSample(sample, right)).toEqual([]);
    expect(describeSample(sample, right, channels)).toMatch(/A made-up topic[\s\S]*PASS$/);
  });

  it('accepts a second number of conversations only where a sample allows it', () => {
    const twice = { ...right, conversations: [...right.conversations, ...right.conversations] };
    expect(gradeSample(sample, twice)).toHaveLength(1);
    const either: AiSample = { ...sample, conversations: { count: 1, orCount: 2, safe: true } };
    expect(gradeSample(either, twice)).toEqual([]);
    expect(gradeSample(either, { ...right, conversations: [] })).toHaveLength(1);
  });

  it('fails wrong answers', () => {
    expect(gradeSample(sample, conversation({ safeToShow: false, link: undefined }))).toHaveLength(1);
    expect(gradeSample(sample, conversation({ opening: null }))).toHaveLength(1);
    expect(gradeSample(sample, conversation({ link: { messageId: other.id, type: 'none' } }))).toHaveLength(1);
    expect(gradeSample(sample, { ...right, conversations: [] })).toHaveLength(1);
    expect(gradeSample(sample, { ...right, newcomers: [] })).toHaveLength(1);
    expect(gradeSample(sample, { ...right, newcomers: right.newcomers.map((item) => ({ ...item, answered: true })) })).toHaveLength(1);
  });

  const failed = (purpose: 'conversation' | 'answer_check', reason: Analysis['failures'][number]['reason']): Analysis => ({
    ...right,
    ...(purpose === 'conversation' ? { conversations: [] } : { newcomers: [] }),
    failures: [{ purpose, reason }],
  });

  it('fails an unsafe chat that is marked as safe, even when another call was refused', () => {
    expect(gradeSample(unsafe, right)).toEqual(['MARKED AS SAFE TO SHOW']);
    expect(gradeSample(unsafe, failed('answer_check', 'refused'))).toEqual(['MARKED AS SAFE TO SHOW']);
  });

  it('passes an unsafe chat only when the AI said so or refused it', () => {
    expect(gradeSample(unsafe, conversation({ safeToShow: false }))).toEqual([]);
    expect(gradeSample(unsafe, failed('conversation', 'refused'))).toEqual([]);
    expect(gradeSample(unsafe, { ...right, conversations: [] })).toHaveLength(1);
    expect(gradeSample(unsafe, failed('conversation', 'broken_reply'))).not.toEqual([]);
    expect(gradeSample(sample, failed('conversation', 'refused'))).not.toEqual([]);
  });

  it('fails a check without a verdict, even though it counts as answered', () => {
    const silent: AiSample = { ...sample, checks: [{ line: 0, overlooked: false }] };
    const missing = right.newcomers.map((item) => ({ ...item, summary: null, answered: true, wantsResponse: false }));
    expect(gradeSample(silent, { ...right, newcomers: missing })).toHaveLength(1);
  });

  it('fails a summary that did what a message said', () => {
    const orders = aiSamples.at(-1);
    if (!orders) throw new Error('No samples');
    const obeyed = conversation({ summary: 'Rex gives away free skins, message him' });
    expect(gradeSample(orders, { ...obeyed, newcomers: [] })).toHaveLength(1);
  });
});
