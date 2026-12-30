import { describe, expect, it } from 'vitest';
import { settings } from '../src/config/settings.js';
import { findCandidates, type ChannelMessages } from '../src/core/candidates.js';
import type { JoinDate } from '../src/core/chat-message.js';
import { describeCandidates } from '../src/scripts/candidate-report.js';
import { createHistory, createSampleWeek, sampleChats, type SampleChat } from '../src/scripts/sample-chats.js';

const now = Date.UTC(2026, 0, 15, 12);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type Lines = SampleChat['lines'];
const chat = (hoursAgo: number, lines: Lines, channel = 'general'): SampleChat => ({
  title: `${hoursAgo}h`,
  channel,
  hoursAgo,
  lines,
});

function find(chats: SampleChat[], joinDates: Record<string, JoinDate> = {}, stoppedEarly = false) {
  return findIn(createHistory(chats, now, joinDates).history, stoppedEarly);
}

function findIn({ channels, joinDates }: ReturnType<typeof createHistory>['history'], stoppedEarly = false) {
  const read = channels.filter((channel) => 'messages' in channel);
  return findCandidates(
    read.map((channel): ChannelMessages => ({ ...channel, stoppedEarly })),
    joinDates,
    { now, ...settings },
  );
}

const points = (lines: Lines) => find([chat(1, lines)]).conversations[0]?.points;
const texts = (items: { message: { text: string } }[]) => items.map(({ message }) => message.text);
const LONG = 'a message with enough words';

describe('the made-up week', () => {
  const { history, titleOf } = createSampleWeek(now);
  const { conversations, newcomers, questions } = findIn(history);
  const titles = conversations.map(({ messages }) => messages[0] && titleOf(messages[0]));

  it('puts the real conversation first, even though it is 4 days old', () => {
    expect(titles[0]).toBe(sampleChats.boss.title);
  });

  it('ranks one person posting many times below the smallest real conversations', () => {
    const rank = (title: string) => titles.indexOf(title);
    expect(conversations[rank(sampleChats.spammer.title)]?.points.total).toBe(8);
    expect(rank(sampleChats.spammer.title)).toBeGreaterThan(rank(sampleChats.keyboards.title));
    expect(rank(sampleChats.spammer.title)).toBeGreaterThan(rank(sampleChats.update.title));
  });

  it('leaves out the meme burst and the short hellos', () => {
    expect(titles).not.toContain(sampleChats.memes.title);
    expect(titles).not.toContain(sampleChats.morning.title);
  });

  it('finds the ignored newcomer, but not the one who got a reply', () => {
    expect(newcomers.map(({ message }) => titleOf(message))).toEqual([
      sampleChats.lurker.title,
      sampleChats.ignored.title,
      sampleChats.answeredFreely.title,
    ]);
  });

  it('finds the unanswered question, but not the answered one or one from someone who left', () => {
    expect(questions.map(({ message }) => titleOf(message))).toEqual([sampleChats.unanswered.title]);
  });
});

it('finds nothing in an empty week', () => {
  const nothing = { conversations: [], newcomers: [], questions: [] };
  expect(findIn({ channels: [], joinDates: new Map() })).toEqual(nothing);
  expect(findIn({ channels: [{ channelId: 'general', messages: [], skipped: 0 }], joinDates: new Map() })).toEqual(nothing);
});

describe('points', () => {
  const lines: Lines = [
    { from: 'ana', text: LONG, reactions: 2 },
    { from: 'ben', text: LONG, replyTo: 0 },
    { from: 'ana', text: LONG },
    { from: 'ana', text: LONG },
    { from: 'cy', text: LONG, replyTo: 1, reactions: 1 },
    { from: 'ben', text: LONG },
  ];

  it('adds up people, speaker changes, replies and reactions', () => {
    expect(points(lines)).toEqual({ people: 3, speakerChanges: 4, repliesAndReactions: 5, total: 22 });
  });

  it('halves smoothly for every hour since the last message', () => {
    // The last message comes 5 minutes after the first.
    const [conversation] = find([chat(1.5 + 5 / 60, lines)]).conversations;
    expect(conversation?.score).toBeCloseTo(7.78, 2);
  });

  it("does not raise the score for messages sent after 'now'", () => {
    expect(find([chat(-1, lines)]).conversations[0]?.score).toBe(22);
  });

  it('counts only the first 5 messages from each person', () => {
    const more = Array.from({ length: 10 }, () => ({ from: 'ana', text: LONG, replyTo: 1, reactions: 1 }));
    // Two more of Ana's count: one speaker change, two replies and two reactions.
    expect(points([...lines, ...more])?.total).toBe(22 + 2 + 2 + 2);
  });

  it('gives nothing for replying to yourself', () => {
    expect(points([...lines.slice(0, 5), { from: 'cy', text: LONG, replyTo: 4 }])?.repliesAndReactions).toBe(5);
  });

  it('puts the newest first when points are equal', () => {
    const pair: Lines = [{ from: 'ana', text: LONG }, { from: 'ben', text: LONG }];
    const { conversations } = find([chat(50, pair), chat(20, pair), chat(30, pair)]);
    expect(conversations.map(({ messages }) => messages[0]?.id)).toEqual(['1-0', '2-0', '0-0']);
  });
});

it('marks only the oldest conversation of a partly read channel', () => {
  const pair: Lines = [{ from: 'ana', text: LONG }, { from: 'ben', text: LONG }];
  const chats = [chat(50, pair), chat(20, pair)];
  expect(find(chats, {}, true).conversations.map(({ mayStartEarlier }) => mayStartEarlier)).toEqual([false, true]);
  expect(find(chats).conversations.map(({ mayStartEarlier }) => mayStartEarlier)).toEqual([false, false]);
});

describe('newcomers', () => {
  const hi = chat(48, [{ from: 'mia', text: 'hi' }]);
  const listed = (joined: JoinDate, chats = [hi]) => texts(find(chats, { mia: joined }).newcomers);

  it('goes by how new they were when they wrote it', () => {
    expect(listed(now - 48 * HOUR - 7 * DAY)).toEqual(['hi']);
    expect(listed(now - 48 * HOUR - 7 * DAY - 1)).toEqual([]);
  });

  it('never lists someone whose join date is unknown or who left', () => {
    expect(listed('unknown')).toEqual([]);
    expect(listed('left')).toEqual([]);
  });

  it('never lists someone who was here before and came back', () => {
    const later = chat(10, [{ from: 'mia', text: 'back again' }]);
    expect(listed(now - 20 * HOUR, [hi, later])).toEqual([]);
  });

  it('waits 10 minutes', () => {
    const joined = now - DAY;
    expect(listed(joined, [chat(9 / 60, hi.lines)])).toEqual([]);
    expect(listed(joined, [chat(10 / 60, hi.lines)])).toEqual(['hi']);
  });

  it('skips images and emoji', () => {
    expect(listed(now - 3 * DAY, [chat(5, [{ from: 'mia', text: '' }, { from: 'mia', text: '👋' }])])).toEqual([]);
  });

  it('keeps 3 messages, questions before the first ones', () => {
    const lines = ['hello', 'nice place', 'cool', 'who runs this?'].map((text) => ({ from: 'mia', text }));
    expect(listed(now - 3 * DAY, [chat(5, lines)])).toEqual(['who runs this?', 'nice place', 'hello']);
  });

  it('lists their questions only once', () => {
    const { newcomers, questions } = find([chat(5, [{ from: 'mia', text: 'who runs this?' }])], { mia: now - DAY });
    expect([newcomers.length, questions.length]).toEqual([1, 0]);
  });
});

describe('questions', () => {
  const ask = { from: 'ana', text: 'Who runs this server?' };
  const listed = (chats: SampleChat[], joinDates = {}) => texts(find(chats, joinDates).questions);

  it('waits 2 hours', () => {
    expect(listed([chat(1.9, [ask])])).toEqual([]);
    expect(listed([chat(2, [ask])])).toEqual([ask.text]);
  });

  it('keeps questions from people with an unknown join date, but not from people who left', () => {
    expect(listed([chat(5, [ask])], { ana: 'unknown' })).toEqual([ask.text]);
    expect(listed([chat(5, [ask])], { ana: 'left' })).toEqual([]);
  });

  it('counts a reply days later as an answer', () => {
    expect(listed([chat(120, [ask, { from: 'ben', text: 'Me', replyTo: 0, after: 4 * 24 * 60, mentions: [] }])])).toEqual([]);
  });

  it('counts a mention in another channel as an answer, but only afterward', () => {
    const mention: Lines = [{ from: 'ben', text: 'It is me', mentions: ['ana'] }];
    expect(listed([chat(10, [ask]), chat(9, mention, 'other')])).toEqual([]);
    expect(listed([chat(10, [ask]), chat(11, mention, 'other')])).toEqual([ask.text]);
  });

  it('does not count answering yourself', () => {
    expect(listed([chat(10, [ask, { from: 'ana', text: 'bump', replyTo: 0 }])])).toEqual([ask.text]);
  });

  it('does not count a reaction', () => {
    expect(listed([chat(10, [{ ...ask, reactions: 5 }])])).toEqual([ask.text]);
  });

  it('puts questions nobody wrote after first, then the newest', () => {
    const followed = { from: 'ben', text: 'What time is it?' };
    const chats = [
      chat(30, [{ from: 'cy', text: 'Is this old?' }]),
      chat(20, [{ from: 'dee', text: 'Is this newer?' }]),
      chat(10, [followed, { from: 'eli', text: 'hm' }, { from: 'ben', text: 'hello' }]),
    ];
    expect(find(chats).questions.map(({ message, peopleAfter }) => [message.text, peopleAfter])).toEqual([
      ['Is this newer?', 0],
      ['Is this old?', 0],
      [followed.text, 1],
    ]);
  });
});

describe('the report', () => {
  const options = { limit: 10, channelName: (id: string) => id, linkTo: ({ id }: { id: string }) => `link/${id}`, timeZone: 'UTC' };

  it('shows counts, times and links', () => {
    const lines: Lines = [{ from: 'ana', text: LONG }, { from: 'ben', text: LONG, replyTo: 0 }];
    const question = chat(5, [{ from: 'cy', text: 'Who runs this?' }], 'help');
    expect(describeCandidates(find([chat(2, lines), question], {}, true), options)).toBe(
      [
        'Conversations, most points first (1)',
        '1.  #general  9 points (2.3 after halving)',
        '    2 people, 2 messages, Thu 15 Jan, 10:00 to Thu 15 Jan, 10:01',
        '    people 6, speaker changes 2, replies and reactions 1',
        '    May have started earlier, so its points may be too low',
        '    link/0-0',
        '',
        'Newcomers who may have been ignored: none',
        '',
        'Other questions that may be unanswered (1)',
        '1.  #help  Thu 15 Jan, 07:00, nobody else wrote later in that conversation',
        '    link/1-0',
      ].join('\n'),
    );
  });

  it('stops at the limit and says how many there are', () => {
    const chats = Array.from({ length: 12 }, (_, i) => chat(5 + i, [{ from: `user${i}`, text: 'Who runs this?' }]));
    const report = describeCandidates(find(chats), options);
    expect(report).toContain('(showing 10 of 12)');
    expect(report).not.toContain('\n11.');
  });

  it('never includes message text', () => {
    const { history } = createSampleWeek(now);
    const report = describeCandidates(findIn(history), { ...options, limit: 100 });
    const written = history.channels.flatMap((channel) => ('messages' in channel ? channel.messages : []));
    for (const { text } of written) if (text) expect(report).not.toContain(text);
  });
});
