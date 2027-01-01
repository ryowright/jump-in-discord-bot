import { ButtonBuilder, ButtonStyle, escapeMarkdown, time, TimestampStyles } from 'discord.js';
import type { OpeningType } from '../core/link.js';
import type { SavedPreviewItem } from '../db/previews.js';
import type { PreviewProblem } from '../generated/prisma/client.js';
import { button, joinParts, mention, row, setupActions, type Screen } from './setup-messages.js';

export interface PreviewProgress {
  step: 'reading' | 'join_dates' | 'checking';
  channels: number;
  messages: number;
  /** AI checks. Set in the last step */
  done?: number;
  total?: number;
  /** Set when it's looking back further because the first try found nothing */
  isFallback: boolean;
}

/** What each item is called. Never certain, because someone may have answered in a way the bot can't see. */
const headings: Record<SavedPreviewItem['kind'], string> = {
  newcomer: 'A newcomer who may not have had a reply',
  question: 'A question that looks unanswered',
  conversation: 'A conversation worth joining',
};

const linkLabels: Record<OpeningType, string> = {
  question: 'Help answer',
  opinion: 'Weigh in',
  shared_experience: 'Share yours',
  showcase: 'Check it out',
  invite: 'Join in',
  none: 'Join the chat',
};

/** The most unread channels to name */
const MAX_NAMED = 5;

const numbers = new Intl.NumberFormat('en');

export function progressScreen({ step, channels, messages, done, total, isFallback }: PreviewProgress): Screen {
  const read = `✅ Read ${countMessages(messages)} in ${countChannels(channels)}`;
  const lines = {
    reading: [`⏳ Reading ${countChannels(channels)}${messages > 0 ? `: ${countMessages(messages)} so far` : ''}`],
    join_dates: [read, '⏳ Checking who’s new'],
    checking: [read, `⏳ Checking conversations and unanswered messages${total ? ` (${done ?? 0} of ${total})` : ''}`],
  }[step];
  return {
    content: joinParts([
      '**Looking for what you missed…**',
      isFallback ? 'Nothing stood out in the last 7 days, so I’m looking back 30. This can take 2 more minutes.' : '',
      lines.join('\n'),
      `${isFallback ? '' : 'This usually takes 1 to 3 minutes. '}You can close this. Run /setup to come back to it.`,
    ]),
    components: [],
  };
}

/** Shown when another copy of the bot is working on it, such as during an update */
export const stillWorkingScreen: Screen = {
  content: '**Looking for what you missed…**\n\nI’m still working on it. Run /setup again in a minute.',
  components: [],
};

export const busyScreen: Screen = {
  content:
    '**I’m already looking through this server for someone else.**\n\nI can only do one at a time. Try again in a few minutes.',
  components: [row(tryAgain(), changeChannels())],
};

export function readyScreen(state: {
  items: SavedPreviewItem[];
  messagesRead: number;
  channelsRead: number;
  daysBack: number;
  unreadChannelIds: string[];
  isIncomplete: boolean;
  isTurnedOn: boolean;
  canLookAgain: boolean;
}): Screen {
  const { items, isIncomplete, isTurnedOn, canLookAgain } = state;
  const buttons = items.map(({ conversationId, kind, linkType }, index) =>
    button(
      `${setupActions.openItem}:${conversationId}`,
      `${index + 1}. ${kind === 'newcomer' ? 'Say hi' : linkLabels[linkType]}`,
      ButtonStyle.Primary,
    ),
  );
  return {
    content: joinParts([
      `**Here’s what you may have missed**\n${describeReading(state)} Only you can see this.`,
      ...items.map(describeItem),
      isIncomplete ? 'I couldn’t check everything, so there may be more.' : '',
      describeUnread(state.unreadChannelIds),
    ]),
    components: [
      row(...buttons),
      row(turnOnButton(isTurnedOn), changeChannels(), ...(canLookAgain ? [lookAgain()] : [])),
    ],
  };
}

export function nothingScreen(state: {
  messagesRead: number;
  channelsRead: number;
  daysBack: number;
  unreadChannelIds: string[];
  canLookAgain: boolean;
}): Screen {
  return {
    content: joinParts([
      `**Nothing stood out this time**\n${describeReading(state)} I didn’t find a missed newcomer, an unanswered question or a conversation to point people to. I leave out anything that looks personal or heated.`,
      'Busier channels work best, so try adding some.',
      describeUnread(state.unreadChannelIds),
    ]),
    components: [row(changeChannels(), ...(state.canLookAgain ? [lookAgain()] : []))],
  };
}

/** For a preview whose items are all in channels that can't be shown anymore */
export const outdatedScreen: Screen = {
  content:
    '**Your last preview is out of date**\n\nIts items are in channels I don’t watch anymore, or that your members can’t see.',
  components: [row(lookAgain(), changeChannels())],
};

export function stoppedScreen(
  problem: PreviewProblem,
  { resetsAt, hasEarlier = false }: { resetsAt?: Date; /** Whether an earlier preview can be shown */ hasEarlier?: boolean } = {},
): Screen {
  // Trying again before the limit starts over would only read everything for nothing.
  const canTryAgain = problem !== 'limit_reached' || !resetsAt || resetsAt.getTime() <= Date.now();
  const reasons: Record<PreviewProblem, string> = {
    ai_failed: 'The AI I use isn’t available right now. Try again in a few minutes.',
    limit_reached: canTryAgain
      ? 'I reached my daily limit for this server before I finished. You can try again now.'
      : `I’ve done all the reading I can for this server today. Try again ${relativeTime(resetsAt)}.`,
    out_of_time: 'This took too long, so I stopped. Trying again can help. So can picking fewer channels.',
    discord_failed: 'I couldn’t read everything from Discord. Try again in a few minutes.',
    interrupted: 'Something interrupted me before I was done.',
  };
  return {
    content: `**I couldn’t finish your preview**\n\n${reasons[problem]} Your channels are saved.`,
    components: [
      row(
        ...(canTryAgain ? [tryAgain()] : []),
        ...(hasEarlier ? [button(`${setupActions.preview}:earlier`, 'Show my last preview')] : []),
        changeChannels(),
      ),
    ],
  };
}

export const turnedOnNotice = `**Saved. You’re in.**

Nothing will be posted yet, because the #trending channel is still being built. When it’s ready, you’ll need to run /setup again. I’ll ask before creating anything.`;

export const expiredItemNotice = 'This item has expired. Run /setup to look again.';
export const hiddenItemNotice =
  'I can’t open this anymore. I don’t watch that channel now, or your members can’t see it.';
export const deletedItemNotice = 'That message was deleted, so I can’t open it.';

export function linkScreen(item: SavedPreviewItem, url: string, isReplacement: boolean): Screen {
  return {
    content: joinParts([
      describeItemDetails(item),
      isReplacement ? 'The message I picked was deleted, so this opens another one from the same conversation.' : '',
    ]),
    components: [row(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Jump to message').setURL(url))],
  };
}

function describeItem(item: SavedPreviewItem, index: number) {
  const { kind, conversation } = item;
  const summary = conversation.summary ? showAsText(conversation.summary) : 'Open it to see what they wrote.';
  // Without the backslash, Discord makes this a numbered list and moves the rest to the next line.
  return `**${index + 1}\\. ${headings[kind]}** · ${mention([conversation.channelId])} · ${relativeTime(conversation.lastActivityAt)}\n${summary}`;
}

function describeItemDetails({ kind, conversation }: SavedPreviewItem) {
  return `**${showAsText(conversation.summary || headings[kind])}**\n${mention([conversation.channelId])} · ${relativeTime(conversation.lastActivityAt)}`;
}

/** Keeps Discord from turning any part of the text into formatting, such as a list or a heading. */
function showAsText(text: string) {
  return escapeMarkdown(text, { heading: true, bulletedList: true, numberedList: true, maskedLink: true });
}

function describeReading(state: { messagesRead: number; channelsRead: number; daysBack: number }) {
  const { messagesRead, channelsRead, daysBack } = state;
  return `I read ${countMessages(messagesRead)} in ${countChannels(channelsRead)}, going back up to ${daysBack} days.`;
}

function describeUnread(channelIds: string[]) {
  if (channelIds.length === 0) return '';
  const more = channelIds.length > MAX_NAMED ? ` and ${channelIds.length - MAX_NAMED} more` : '';
  return `I couldn’t read ${mention(channelIds.slice(0, MAX_NAMED))}${more}. **Change channels** shows what’s wrong, unless it was only a hiccup.`;
}

/** Discord keeps this up to date, such as "2 days ago". */
function relativeTime(date: Date | undefined) {
  return date ? time(date, TimestampStyles.RelativeTime) : 'later';
}

function countMessages(count: number) {
  return `${numbers.format(count)} ${count === 1 ? 'message' : 'messages'}`;
}

function countChannels(count: number) {
  return `${count} ${count === 1 ? 'channel' : 'channels'}`;
}

function turnOnButton(isTurnedOn: boolean) {
  return isTurnedOn
    ? button(setupActions.turnOn, 'Turned on').setDisabled(true)
    : button(setupActions.turnOn, 'Turn it on', ButtonStyle.Success);
}

function changeChannels() {
  return button(setupActions.chooseChannels, 'Change channels');
}

function lookAgain() {
  return button(`${setupActions.preview}:again`, 'Look again');
}

function tryAgain() {
  return button(`${setupActions.preview}:again`, 'Try again', ButtonStyle.Primary);
}
