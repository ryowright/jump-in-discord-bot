import { describe, expect, it } from 'vitest';
import { settings } from '../src/config/settings.js';
import { findCandidates, type Candidates } from '../src/core/candidates.js';
import type { ChatMessage } from '../src/core/chat-message.js';
import {
  leaveOutChecked,
  pickPreviewItems,
  type CheckedConversation,
  type CheckedMessage,
} from '../src/core/preview.js';
import { createSampleWeek } from '../src/scripts/sample-chats.js';

const message = (id: string, authorId = id): ChatMessage => ({
  id,
  channelId: 'general',
  authorId,
  sentAt: 0,
  text: 'secret',
  mentionedUserIds: [],
  reactionCount: 0,
});
const missed = (id: string, changes: Partial<CheckedMessage> & { by?: string } = {}): CheckedMessage => ({
  message: message(id, changes.by),
  summary: `About ${id}`,
  answered: false,
  wantsResponse: true,
  safeToShow: true,
  ...changes,
});
const chat = (id: string, changes: Partial<CheckedConversation> = {}): CheckedConversation => ({
  channelId: 'general',
  messages: [message(`${id}-1`), message(`${id}-2`)],
  summary: `About ${id}`,
  opening: { messageId: `${id}-1`, type: 'opinion' },
  safeToShow: true,
  link: { messageId: `${id}-1`, type: 'opinion' },
  ...changes,
});
const pick = (found: Partial<Parameters<typeof pickPreviewItems>[0]>) =>
  pickPreviewItems({ newcomers: [], questions: [], conversations: [], ...found }, settings).map(({ summary }) =>
    summary?.replace('About ', '') ?? 'no summary',
  );

describe('picking preview items', () => {
  it('shows newcomers, then questions, then the best conversations, and always leaves room for one', () => {
    expect(
      pick({
        newcomers: [missed('n1'), missed('n2'), missed('n3')],
        questions: [missed('q1'), missed('q2'), missed('q3')],
        conversations: [chat('c1'), chat('c2')],
      }),
    ).toEqual(['n1', 'n2', 'q1', 'q2', 'c1']);
  });

  it('gives spare places to more newcomers, then questions, and keeps the order', () => {
    const newcomers = [missed('n1'), missed('n2'), missed('n3')];
    expect(pick({ newcomers, conversations: [chat('c1')] })).toEqual(['n1', 'n2', 'n3', 'c1']);
    expect(pick({ newcomers, questions: ['q1', 'q2', 'q3'].map((id) => missed(id)) })).toEqual(['n1', 'n2', 'n3', 'q1', 'q2']);
  });

  it('shows one or two items without padding, and nothing when there is nothing', () => {
    expect(pick({ questions: [missed('q1')] })).toEqual(['q1']);
    expect(pick({})).toEqual([]);
  });

  it.each([
    ['answered', { answered: true }],
    ['not asking for a response', { wantsResponse: false }],
    ['not safe to show', { safeToShow: false }],
  ])('never shows a message that is %s', (_, changes) => {
    expect(pick({ newcomers: [missed('n1', changes)], questions: [missed('q1', changes)] })).toEqual([]);
  });

  it('still shows someone who was missed when the AI wrote no usable summary, but after the others', () => {
    const newcomers = [missed('n1', { summary: null }), missed('n2')];
    expect(pick({ newcomers, questions: [missed('q1', { summary: null })] })).toEqual(['n2', 'no summary', 'no summary']);
    const samePerson = [missed('n1', { summary: null, by: 'mia' }), missed('n2', { by: 'mia' })];
    expect(pick({ newcomers: samePerson })).toEqual(['n2']);
    for (const changes of [{ answered: true }, { wantsResponse: false }, { safeToShow: false }]) {
      expect(pick({ newcomers: [missed('n1', { summary: null, ...changes })] })).toEqual([]);
    }
  });

  it('never shows an unsafe conversation, or one without a summary or link', () => {
    const conversations = [
      chat('c1', { safeToShow: false }),
      chat('c2', { summary: null }),
      chat('c3', { link: undefined }),
    ];
    expect(pick({ conversations })).toEqual([]);
  });

  it('shows each person once per list', () => {
    expect(pick({ newcomers: [missed('n1', { by: 'mia' }), missed('n2', { by: 'mia' }), missed('n3')] })).toEqual(['n1', 'n3']);
  });

  it('never shows the same message twice', () => {
    expect(pick({ questions: [missed('c1-2')], conversations: [chat('c1'), chat('c2')] })).toEqual(['c1-2', 'c2']);
    // The third newcomer only gets a place after the conversations.
    const newcomers = [missed('n1'), missed('n2'), missed('c1-2')];
    expect(pick({ newcomers, conversations: [chat('c1')] })).toEqual(['n1', 'n2', 'c1']);
  });
});

describe('looking further back', () => {
  it('leaves out only what the AI already looked at', () => {
    const now = Date.UTC(2026, 0, 15, 12);
    const { history } = createSampleWeek(now);
    const channels = history.channels.flatMap((item) => ('messages' in item ? [{ ...item, stoppedEarly: false }] : []));
    const all: Candidates = findCandidates(channels, history.joinDates, { now, ...settings });
    expect(all.conversations.length).toBeGreaterThan(2);
    expect(all.newcomers.length).toBeGreaterThan(1);

    const left = leaveOutChecked(all, all, { aiConversations: 2, aiChecksPerList: 1 });
    expect(left.conversations).toEqual(all.conversations.slice(2));
    expect(left.newcomers).toEqual(all.newcomers.slice(1));
    expect(left.questions).toEqual(all.questions.slice(1));
    expect(leaveOutChecked(all, all, settings)).toEqual({ conversations: [], newcomers: [], questions: [] });
  });
});
