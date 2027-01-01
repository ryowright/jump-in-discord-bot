import type { ChannelHistory, ServerHistory } from '../discord/message-history.js';

/** Describes what was read using counts only. Must never include message text. */
export function describeHistory(
  { channels, joinDates }: ServerHistory,
  options: { days: number; channelName: (id: string) => string },
): string {
  const { days, channelName } = options;
  const dates = [...joinDates.values()];
  const count = (kind: string) => dates.filter((date) => date === kind).length;
  const left = count('left');
  const unknown = count('unknown');
  const messages = channels.flatMap((channel) => ('messages' in channel ? channel.messages : []));
  const people = new Set(messages.map(({ authorId }) => authorId)).size;
  return [
    ...channels.map((channel) => `#${channelName(channel.channelId)}: ${describeChannel(channel, days)}`),
    '',
    `Total: ${messages.length} messages from ${people} people`,
    `Join dates of ${dates.length} people with a message that may be unanswered: ${dates.length - left - unknown} found, ${left} left the server, ${unknown} unknown`,
  ].join('\n');
}

function describeChannel(channel: ChannelHistory, days: number) {
  if ('problem' in channel) return `not read (${channel.problem.replaceAll('_', ' ')})`;
  const { messages, skipped, stoppedBy } = channel;
  const reach = stoppedBy
    ? `stopped early (${stoppedBy.replaceAll('_', ' ')}), so older messages may be missing`
    : `all of the last ${days} days`;
  return `${messages.length} messages, ${skipped} skipped, ${reach}`;
}
