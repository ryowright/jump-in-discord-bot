import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  RoleSelectMenuBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { ChannelProblem } from './channel-access.js';

/** What each button and menu does. The part after "setup:" in its custom ID. */
export const setupActions = {
  chooseChannels: 'choose-channels',
  watchSuggested: 'watch-suggested',
  pickChannels: 'pick-channels',
  changeRole: 'change-role',
  pickRole: 'pick-role',
  everyone: 'everyone',
  preview: 'preview',
  openItem: 'open-item',
  turnOn: 'turn-on',
} as const;

export interface RefusedChannel {
  id: string;
  problem: ChannelProblem;
}

export interface Screen {
  content: string;
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}

/** Discord's limit for one menu */
const MAX_CHANNELS = 25;

export const reasons: Record<ChannelProblem, string> = {
  not_a_text_channel: 'This isn’t a text channel, or it was deleted.',
  hidden_from_bot:
    'I don’t have access to this channel. Choosing a member role doesn’t give me access. If members use this channel, open its permissions, add me, and allow **View Channel** and **Read Message History**. If it’s private, leave it out.',
  private: 'This is private. Members can’t see it, and I could reveal what’s said there.',
  no_history_for_members:
    'Members can’t read older messages here, so links to them wouldn’t open. It needs **Read Message History** for members.',
  age_restricted: 'This is age-restricted, and I could show its topics to everyone.',
  no_history_for_bot: 'I’m missing **Read Message History** here. Add it for me in the channel’s permissions.',
};

export const introScreen: Screen = {
  content: `**Set up Jump In**
I find conversations your members might want to join. Only you can see this message.

**What I read:** recent and new messages in the channels you pick. I refuse channels your members can't see.
**What goes to the AI:** Message text from those channels. Usernames become labels like "User 1", but names typed inside a message are still sent. I don't use messages to train AI.
**What I store:** message and member IDs, short summaries and activity counts. Never message text. I delete everything if you remove me.`,
  components: [row(button(setupActions.chooseChannels, 'Choose channels', ButtonStyle.Primary))],
};

export const loadingScreen: Screen = { content: 'Checking your channels…', components: [] };

export function roleScreen(notice = ''): Screen {
  return {
    content: joinParts([
      notice,
      '**Which role do your members get?**',
      'I only watch channels your members can see, so I need to know who counts as a member. If people need a role before they can see your main channels, pick that role.',
    ]),
    components: [
      row(new RoleSelectMenuBuilder().setCustomId(customId(setupActions.pickRole)).setPlaceholder('Pick the member role')),
      row(button(setupActions.everyone, 'Members don’t need a role')),
    ],
  };
}

export function channelScreen(state: {
  /** Makes this screen's menu new to Discord, so it can't keep showing an earlier choice */
  id: string;
  /** Null means everyone in the server */
  audienceRoleId: string | null;
  watched: string[];
  suggested?: string[];
  refused?: RefusedChannel[];
  notice?: string;
}): Screen {
  const { id, audienceRoleId, watched, suggested = [], refused = [], notice = '' } = state;
  const selected = watched.length > 0 ? watched : suggested;

  const menu = new ChannelSelectMenuBuilder()
    .setCustomId(customId(setupActions.pickChannels, id))
    .setPlaceholder('Pick text channels')
    .setChannelTypes(ChannelType.GuildText)
    .setMinValues(1)
    .setMaxValues(MAX_CHANNELS);
  if (selected.length > 0) menu.setDefaultChannels(selected);

  const buttons = [button(setupActions.changeRole, 'Change member role')];
  if (watched.length > 0) buttons.unshift(button(setupActions.preview, 'See what I missed', ButtonStyle.Primary));
  if (selected === suggested && suggested.length > 0) {
    buttons.unshift(button(setupActions.watchSuggested, 'Watch these channels', ButtonStyle.Primary));
  }

  return {
    content: joinParts([
      notice,
      describeSelection(watched, suggested),
      describeRefused(refused),
      `Members: ${audienceRoleId ? `<@&${audienceRoleId}>` : 'everyone in the server'}`,
    ]),
    components: [row(menu), row(...buttons)],
  };
}

function describeSelection(watched: string[], suggested: string[]) {
  if (watched.length > 0) {
    return `**Watching:** ${mention(watched)}\nTo change this, pick channels below. Your choice saves right away.`;
  }
  if (suggested.length > 0) {
    return `**These look like your busiest channels:** ${mention(suggested)}\nWatch these, or pick your own below. You can choose up to ${MAX_CHANNELS}.`;
  }
  return `**Pick the channels to watch.** You can choose up to ${MAX_CHANNELS}. Your choice saves right away.`;
}

/** Groups channels by reason, so 25 refused channels still fit in one message. */
function describeRefused(refused: RefusedChannel[]) {
  if (refused.length === 0) return '';
  const groups = Map.groupBy(refused, ({ problem }) => problem);
  const lines = [...groups].map(
    ([problem, channels]) => `- ${mention(channels.map(({ id }) => id))}: ${reasons[problem]}`,
  );
  return `**I can’t watch:**\n${lines.join('\n')}`;
}

export function mention(channelIds: string[]) {
  return channelIds.map((id) => `<#${id}>`).join(' ');
}

export function joinParts(parts: string[]) {
  return parts.filter(Boolean).join('\n\n');
}

function customId(...parts: string[]) {
  return ['setup', ...parts].join(':');
}

export function button(action: string, label: string, style = ButtonStyle.Secondary) {
  return new ButtonBuilder().setCustomId(customId(action)).setLabel(label).setStyle(style);
}

export function row(...components: MessageActionRowComponentBuilder[]) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(components);
}
