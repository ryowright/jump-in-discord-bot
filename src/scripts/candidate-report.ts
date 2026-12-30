import type { Candidates, RankedConversation } from '../core/candidates.js';
import type { ChatMessage } from '../core/chat-message.js';
import type { UnansweredMessage } from '../core/unanswered.js';

interface ReportOptions {
  /** The most items to show in each list */
  limit: number;
  channelName: (id: string) => string;
  linkTo: (message: ChatMessage) => string;
  /** Defaults to this computer's */
  timeZone?: string;
}

/** Describes candidates using counts, times and links. Must never include message text. */
export function describeCandidates(
  { conversations, newcomers, questions }: Candidates,
  options: ReportOptions,
): string {
  return [
    describeList('Conversations, most points first', conversations, describeConversation, options),
    describeList('Newcomers who may have been ignored', newcomers, describeUnanswered, options),
    describeList('Other questions that may be unanswered', questions, describeUnanswered, options),
  ].join('\n\n');
}

function describeList<Item>(
  title: string,
  items: Item[],
  describe: (item: Item, options: ReportOptions) => string[],
  options: ReportOptions,
) {
  if (items.length === 0) return `${title}: none`;
  const { limit } = options;
  const shown = items.length > limit ? `showing ${limit} of ${items.length}` : `${items.length}`;
  const lines = items.slice(0, limit).map((item, index) => {
    const [first, ...rest] = describe(item, options);
    return [`${`${index + 1}.`.padEnd(4)}${first}`, ...rest.map((line) => `    ${line}`)].join('\n');
  });
  return [`${title} (${shown})`, ...lines].join('\n');
}

function describeConversation(conversation: RankedConversation, options: ReportOptions): string[] {
  const { channelId, messages, points, score, mayStartEarlier } = conversation;
  const [first, last] = [messages[0], messages.at(-1)];
  if (!first || !last) return [];
  const halved = score < 0.1 ? 'under 0.1' : score.toFixed(1);
  return [
    `#${options.channelName(channelId)}  ${points.total} points (${halved} after halving)`,
    `${points.people} people, ${messages.length} messages, ${formatTime(first, options)} to ${formatTime(last, options)}`,
    `people ${3 * points.people}, speaker changes ${2 * points.speakerChanges}, replies and reactions ${points.repliesAndReactions}`,
    ...(mayStartEarlier ? ['May have started earlier, so its points may be too low'] : []),
    options.linkTo(first),
  ];
}

function describeUnanswered({ message, peopleAfter }: UnansweredMessage, options: ReportOptions): string[] {
  const after = peopleAfter === 0 ? 'nobody else' : peopleAfter === 1 ? '1 other person' : `${peopleAfter} other people`;
  return [
    `#${options.channelName(message.channelId)}  ${formatTime(message, options)}, ${after} wrote later in that conversation`,
    options.linkTo(message),
  ];
}

function formatTime({ sentAt }: ChatMessage, { timeZone }: ReportOptions) {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(sentAt);
}
