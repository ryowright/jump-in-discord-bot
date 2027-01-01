import type { ChatMessage, JoinDate } from '../core/chat-message.js';
import type { ServerHistory } from '../discord/message-history.js';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

interface Line {
  from: string;
  /** Empty for an image */
  text: string;
  /** Minutes since the line before. Default 1 */
  after?: number;
  /** Which line of this chat it replies to, counting from 0 */
  replyTo?: number;
  mentions?: string[];
  reactions?: number;
}

export interface SampleChat {
  title: string;
  channel: string;
  /** When the first line was written */
  hoursAgo: number;
  lines: Line[];
}

/** Made-up chats, never copied from real people. */
export const sampleChats = {
  boss: {
    title: 'Real conversation: stuck on a boss, 4 days ago',
    channel: 'gaming',
    hoursAgo: 4 * 24,
    lines: [
      { from: 'ana', text: 'I have been stuck on the clock tower boss for three days', reactions: 2 },
      { from: 'ben', text: 'Same, the second phase destroys me every single time', replyTo: 0 },
      { from: 'cy', text: 'Try the ice build, it slows down the big swing', reactions: 3 },
      { from: 'ana', text: 'Does ice even work in the second phase?', replyTo: 2 },
      { from: 'cy', text: 'It does, but only while the floor is dark', replyTo: 3 },
      { from: 'dee', text: 'I beat it with fists and way too much patience', reactions: 4 },
      { from: 'ben', text: 'You did what', replyTo: 5 },
      { from: 'dee', text: 'It took me about ninety tries, worth it', replyTo: 6 },
      { from: 'ana', text: 'Okay I am going to try ice tonight', after: 3 },
      { from: 'ben', text: 'Tell us how it goes please' },
    ],
  },
  keyboards: {
    title: 'Small conversation: keyboards, 2 days ago',
    channel: 'general',
    hoursAgo: 2 * 24,
    lines: [
      { from: 'eli', text: 'My new keyboard finally came in the mail' },
      { from: 'fay', text: 'Which switches did you end up getting?', replyTo: 0 },
      { from: 'eli', text: 'The quiet ones, my roommate begged me', replyTo: 1 },
      { from: 'fay', text: 'Your roommate is a wise person' },
    ],
  },
  spammer: {
    title: 'One person posting many times, 30 hours ago',
    channel: 'general',
    hoursAgo: 30,
    lines: [
      ...Array.from({ length: 30 }, (_, i) => ({ from: 'gus', text: `Come watch my stream tonight, part ${i + 1}` })),
      { from: 'hal', text: 'Please stop posting this here' },
    ],
  },
  memes: {
    title: 'Meme burst, 20 hours ago',
    channel: 'general',
    hoursAgo: 20,
    lines: [
      { from: 'ivy', text: '', reactions: 40 },
      ...['ben', 'cy', 'dee', 'eli', 'fay', 'gus', 'hal'].map((from) => ({ from, text: 'LMAO 😂', after: 0.2 })),
    ],
  },
  morning: {
    title: 'Short hellos, 9 hours ago',
    channel: 'general',
    hoursAgo: 9,
    lines: [
      { from: 'jo', text: 'morning' },
      { from: 'ana', text: 'morning!' },
      { from: 'ben', text: 'hey hey' },
    ],
  },
  pair: {
    title: 'Two people in a long chat, 1 day ago',
    channel: 'gaming',
    hoursAgo: 24,
    lines: Array.from({ length: 24 }, (_, i) => ({
      from: i % 2 ? 'kit' : 'lou',
      text: `Here is another thought about our farm, number ${i + 1}`,
    })),
  },
  update: {
    title: 'Latest conversation: the game update, 1 hour ago',
    channel: 'gaming',
    hoursAgo: 1,
    lines: [
      { from: 'dee', text: 'They made healers useless in this update' },
      { from: 'jo', text: 'I kind of like it, games are faster now', replyTo: 0 },
      { from: 'dee', text: 'Faster because nobody survives anymore', reactions: 1 },
    ],
  },
  oldReply: {
    title: 'Picked up again a day later: movie night',
    channel: 'general',
    hoursAgo: 5 * 24,
    lines: [
      { from: 'fay', text: 'We should do a movie night this week', reactions: 5 },
      { from: 'hal', text: 'Yes, but no horror films this time', replyTo: 0 },
      { from: 'ivy', text: 'Friday works well for me', replyTo: 0, after: 26 * 60 },
      { from: 'fay', text: 'Friday it is, I will bring popcorn', after: 2 },
    ],
  },
  ignored: {
    title: 'Ignored newcomer: Mia says hi, 3 days ago',
    channel: 'introductions',
    hoursAgo: 3 * 24,
    lines: [{ from: 'mia', text: 'Hi everyone, I just joined and I love puzzle games' }],
  },
  welcomed: {
    title: 'Newcomer who got a reply (should not be listed)',
    channel: 'introductions',
    hoursAgo: 2 * 24,
    lines: [
      { from: 'ned', text: 'Hello all, I am new here' },
      { from: 'ana', text: 'Welcome Ned!', replyTo: 0, after: 5 },
    ],
  },
  answeredFreely: {
    title: 'Newcomer welcomed without the reply button (for the AI to rule out)',
    channel: 'introductions',
    hoursAgo: 40,
    lines: [
      { from: 'ora', text: 'Hey, a friend sent me here' },
      { from: 'ben', text: 'Welcome to the server, good to have you', after: 4 },
    ],
  },
  lurker: {
    title: 'Newcomer who is only lurking (for the AI to rule out)',
    channel: 'introductions',
    hoursAgo: 12,
    lines: [{ from: 'pia', text: 'not much of a talker, only reading along' }],
  },
  unanswered: {
    title: 'Unanswered question: a microphone, 50 hours ago',
    channel: 'help',
    hoursAgo: 50,
    lines: [{ from: 'jo', text: 'Anyone know why my microphone echoes in voice chat' }],
  },
  helped: {
    title: 'Answered question (should not be listed as unanswered)',
    channel: 'help',
    hoursAgo: 30,
    lines: [
      { from: 'kit', text: 'How do I change my name color?' },
      { from: 'cy', text: 'Open the roles channel and pick one', mentions: ['kit'], after: 90 },
    ],
  },
  left: {
    title: 'Question from someone who left (should not be listed)',
    channel: 'help',
    hoursAgo: 60,
    lines: [{ from: 'rex', text: 'Is there a list of the server rules?' }],
  },
} satisfies Record<string, SampleChat>;

/** Turns made-up chats into what the bot reads from Discord. */
export function createHistory(chats: SampleChat[], now: number, joinDates: Record<string, JoinDate> = {}) {
  const titles = new Map<string, string>();
  const messages: ChatMessage[] = chats.flatMap(({ title, channel, hoursAgo, lines }, chatIndex) => {
    let sentAt = now - hoursAgo * HOUR_MS;
    return lines.map(({ from, text, after = 1, replyTo, mentions = [], reactions = 0 }, index) => {
      if (index > 0) sentAt += after * MINUTE_MS;
      const id = `${chatIndex}-${index}`;
      titles.set(id, title);
      const answered = replyTo === undefined ? undefined : lines[replyTo];
      return {
        id,
        channelId: channel,
        authorId: from,
        sentAt,
        text,
        ...(answered && { replyToId: `${chatIndex}-${replyTo}` }),
        // Discord also counts a reply as a mention, unless the sender turns that off.
        mentionedUserIds: answered ? [...mentions, answered.from] : mentions,
        reactionCount: reactions,
      };
    });
  });
  messages.sort((a, b) => a.sentAt - b.sentAt);

  const people = [...new Set(messages.map(({ authorId }) => authorId))];
  const history: ServerHistory = {
    channels: [...new Set(messages.map(({ channelId }) => channelId))].map((channelId) => ({
      channelId,
      messages: messages.filter((message) => message.channelId === channelId),
      skipped: 0,
    })),
    joinDates: new Map(people.map((id) => [id, joinDates[id] ?? now - 400 * DAY_MS])),
  };
  return { history, titleOf: ({ id }: ChatMessage) => titles.get(id) ?? id };
}

export function createSampleWeek(now: number) {
  return createHistory(Object.values(sampleChats), now, {
    mia: now - 3 * DAY_MS - HOUR_MS,
    ned: now - 2 * DAY_MS - HOUR_MS,
    ora: now - 41 * HOUR_MS,
    pia: now - 13 * HOUR_MS,
    rex: 'left',
    hal: 'unknown',
  });
}

/** A made-up busy server: long chats all week, with newcomers and questions in between. For timing. */
export function createBusyWeek(now: number) {
  const topics = ['garden', 'keyboard', 'raid', 'playlist', 'recipe', 'bike', 'puzzle', 'camera'];
  const remarks = [
    'I changed my whole {} setup last weekend and it was worth it',
    'Honestly the {} advice in here is better than anywhere else',
    'Has anyone tried doing the {} part backwards first',
    'That is how I broke my first {} so be careful with it',
    'I keep going back and forth on what to do about the {}',
    'Give it a week, every {} feels strange in the beginning',
    'My brother has the same {} and he never complains about it',
  ];
  const people = Array.from({ length: 40 }, (_, i) => `person${i}`);
  const chats: SampleChat[] = [];
  for (let hoursAgo = 160; hoursAgo > 4; hoursAgo -= 4) {
    const n = chats.length;
    const topic = topics[n % topics.length] ?? '';
    const channel = `channel${n % 5}`;
    chats.push({
      title: `chat ${n}`,
      channel,
      hoursAgo,
      lines: Array.from({ length: 20 + ((n * 37) % 130) }, (_, i) => ({
        from: people[(n + i * 7 + (i % 3)) % people.length] ?? '',
        text: `${remarks[(i + n) % remarks.length]?.replace('{}', topic)}, thought ${i + 1}`,
      })),
    });
    chats.push(
      n % 4 === 0
        ? { title: 'newcomer', channel, hoursAgo: hoursAgo - 3.4, lines: [{ from: `new${n}`, text: `Hi all, I just joined because of the ${topic} talk` }] }
        : { title: 'question', channel, hoursAgo: hoursAgo - 3.4, lines: [{ from: `asker${n}`, text: `Does anyone know where to buy parts for a ${topic}?` }] },
    );
  }
  const joinDates = Object.fromEntries(
    chats.flatMap(({ hoursAgo, lines }) =>
      lines.filter(({ from }) => from.startsWith('new')).map(({ from }) => [from, now - (hoursAgo + 1) * HOUR_MS]),
    ),
  );
  return createHistory(chats, now, joinDates);
}
