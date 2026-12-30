import { describe, expect, it } from 'vitest';
import { checkReply, combineCarefully } from '../src/ai/reply.js';
import { settings } from '../src/config/settings.js';

const prompt = {
  messageIds: new Map([['m1', '101'], ['m2', '102'], ['m3', '103'], ['m4', '104']]),
  conversationIds: new Map([['c1', 'known']]),
};
const messages = [
  { id: '101', text: 'I put the blue lamp next to the old green sofa' },
  { id: '102', text: 'two' },
  { id: '103', text: 'three' },
  { id: '104', text: 'my lamp isn’t bright' },
];
const found = (changes: object = {}) => ({
  existing_id: null,
  message_ids: ['m1', 'm2'],
  summary: 'Where to put a lamp',
  opening: { message_id: 'm1', type: 'question' },
  safe_to_show: true,
  ...changes,
});
const check = (changes: object = {}) => ({
  message_id: 'm3',
  summary: 'Asks for lamp advice',
  answered: false,
  wants_response: true,
  safe_to_show: true,
  ...changes,
});

function read(conversations: object[], checks: object[] = [], checkIds: string[] = [], findConversations = true) {
  const reply = checkReply(
    JSON.stringify({ conversations, answered_checks: checks }),
    prompt,
    { messages, checkIds, findConversations },
    settings,
  );
  if (!reply.ok) throw new Error(reply.problem);
  return { ...reply.result, summaryMissing: reply.summaryMissing };
}

describe('checkReply', () => {
  it('turns short IDs back into real ones', () => {
    expect(read([found({ existing_id: 'c1' })]).conversations).toEqual([
      {
        existingId: 'known',
        summary: 'Where to put a lamp',
        messageIds: ['101', '102'],
        opening: { messageId: '101', type: 'question' },
        safeToShow: true,
      },
    ]);
  });

  it('drops made-up message and conversation IDs', () => {
    const [conversation] = read([found({ existing_id: 'c7', message_ids: ['m2', 'm99', '101', 'm1', 'm1'] })]).conversations;
    expect(conversation).toMatchObject({ existingId: null, messageIds: ['101', '102'] });
    expect(read([found({ message_ids: ['m98', 'm99'] })]).conversations).toEqual([]);
  });

  it.each([
    { message_id: 'm99', type: 'question' },
    { message_id: 'm3', type: 'question' },
    { message_id: null, type: 'question' },
    { message_id: 'm1', type: 'none' },
  ])('drops the opening %j', (opening) => {
    expect(read([found({ opening })]).conversations[0]?.opening).toBeNull();
  });

  it('accepts a type with other capitals', () => {
    expect(read([found({ opening: { message_id: 'm1', type: 'Shared_Experience' } })]).conversations[0]?.opening?.type).toBe('shared_experience');
  });

  it('uses a message only once', () => {
    const { conversations } = read([found(), found({ message_ids: ['m2', 'm3'] })]);
    expect(conversations.map(({ messageIds }) => messageIds)).toEqual([['101', '102'], ['103']]);
  });

  it('marks a conversation that shares a message with an unsafe one as unsafe too', () => {
    const { conversations } = read([
      found({ existing_id: 'c1' }),
      found({ message_ids: ['m2', 'm3'], safe_to_show: false }),
      found({ message_ids: ['m4'] }),
    ]);
    expect(conversations.map(({ messageIds, safeToShow }) => [messageIds, safeToShow])).toEqual([
      [['101', '102'], false],
      [['103'], false],
      [['104'], true],
    ]);
  });

  it.each([{ message_ids: ['101', 'm99'] }, { existing_id: 'c7' }])(
    'refuses the whole reply when it is not clear what is unsafe: %j',
    (unclear) => {
      expect(() => read([found({ ...unclear, safe_to_show: false }), found()])).toThrow('unsafe');
      expect(() => read([found(unclear)])).not.toThrow();
    },
  );

  it('keeps the news that a known conversation became unsafe, even without real messages', () => {
    const unsafe = found({ existing_id: 'c1', message_ids: ['m99'], safe_to_show: false });
    expect(read([unsafe]).conversations).toMatchObject([{ existingId: 'known', messageIds: [], safeToShow: false }]);
  });

  it('ignores conversations when only answers were asked for', () => {
    expect(read([found()], [], [], false).conversations).toEqual([]);
  });

  it('treats a message without a verdict as answered', () => {
    const silent = { answered: true, wantsResponse: false, safeToShow: false };
    expect(read([], [], ['103']).answerChecks).toMatchObject([{ messageId: '103', ...silent }]);
    expect(read([], [check({ message_id: 'm99' })], ['103']).answerChecks).toMatchObject([silent]);
  });

  it('goes with the careful verdict when there are two', () => {
    const checks = [check(), check({ answered: true, wants_response: false, safe_to_show: false })];
    expect(read([], checks, ['103']).answerChecks).toMatchObject([{ answered: true, wantsResponse: false, safeToShow: false }]);
  });

  it('drops verdicts for messages it did not ask about', () => {
    expect(read([], [check(), check({ message_id: 'm4' })], ['103']).answerChecks).toHaveLength(1);
  });

  it.each([
    '',
    'x'.repeat(121),
    'User 2 wants a lamp',
    'What user2 thinks of lamps',
    'What user\u00a0#2 thinks of lamps',
    'Lo que dice Usuario 2',
    'ユーザー2の話',
    'Lamps at bit.ly/abc',
    'Ask @everyone about lamps',
    'Lamps, see https://example.com',
    'Lamps\nand sofas',
    'They put the blue lamp next to the old green sofa',
    'Why the blue lamp next to the old green',
    'My lamp isn\'t bright!',
  ])('refuses the summary %j', (summary) => {
    const { conversations, summaryMissing } = read([found({ summary })]);
    expect(conversations[0]?.summary).toBeNull();
    expect(summaryMissing).toBe(true);
  });

  it.each(['Season 3 of the lamp show', 'Moving a blue lamp next to the old couch', 'Lamps on itch.io and in Lamp 2.0'])(
    'accepts the summary %j',
    (summary) => {
      expect(read([found({ summary })]).conversations[0]?.summary).toBe(summary);
    },
  );

  it('does not ask again for a summary that will never be shown', () => {
    expect(read([found({ summary: '', safe_to_show: false })]).summaryMissing).toBe(false);
    expect(read([], [check({ summary: '', answered: true })], ['103']).summaryMissing).toBe(false);
    expect(read([], [check({ summary: '' })], ['103']).summaryMissing).toBe(true);
  });

  it('says where a broken reply is wrong without quoting it', () => {
    const broken = (text: string) => checkReply(text, prompt, { messages, checkIds: [], findConversations: true }, settings);
    expect(broken('secret text')).toEqual({ ok: false, problem: 'not JSON' });
    const wrong = broken(JSON.stringify({ conversations: [found({ safe_to_show: 'secret text' })], answered_checks: [] }));
    expect(wrong).toEqual({ ok: false, problem: 'wrong shape: conversations.0.safe_to_show (invalid_type)' });
  });
});

describe('combineCarefully', () => {
  const unsafe = { safe_to_show: false };

  it('takes the better summaries of the second reply, but keeps what the first found unsafe', () => {
    const first = read([found(unsafe), found({ message_ids: ['m3'], summary: '' })]);
    const second = read([found(), found({ message_ids: ['m3'] })]);
    expect(combineCarefully(first, second).conversations).toMatchObject([
      { messageIds: ['101', '102'], safeToShow: false },
      { messageIds: ['103'], safeToShow: true, summary: 'Where to put a lamp' },
    ]);
  });

  it('keeps a known conversation unsafe, even when the second reply leaves it out', () => {
    const first = read([found({ ...unsafe, existing_id: 'c1' })]);
    expect(combineCarefully(first, read([])).conversations).toMatchObject([{ existingId: 'known', safeToShow: false }]);
    const second = read([found({ existing_id: 'c1', message_ids: ['m4'] })]);
    expect(combineCarefully(first, second).conversations).toMatchObject([{ existingId: 'known', safeToShow: false }]);
  });

  it('keeps the careful answers', () => {
    const careful = read([], [check({ answered: true, wants_response: false, ...unsafe })], ['103']);
    const other = read([], [check()], ['103']);
    for (const [first, second] of [[careful, other], [other, careful]] as const) {
      expect(combineCarefully(first, second).answerChecks).toMatchObject([{ answered: true, wantsResponse: false, safeToShow: false }]);
    }
  });
});
