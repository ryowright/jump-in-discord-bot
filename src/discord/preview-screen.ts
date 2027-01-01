import type { Guild } from 'discord.js';
import { settings } from '../config/settings.js';
import { nextReset } from '../db/ai-calls.js';
import type { Db } from '../db/client.js';
import { loadLatestPreview, type SavedPreview } from '../db/previews.js';
import { isTurnedOn } from '../db/servers.js';
import { loadSetup, type Setup } from '../db/setup.js';
import { findHistoryProblem } from './message-history.js';
import { nothingScreen, outdatedScreen, readyScreen, stoppedScreen } from './preview-messages.js';
import type { Screen } from './setup-messages.js';

/**
 * Shows a finished preview. Channels are checked again each time, because they may have become
 * private since.
 */
export async function createPreviewScreen(guild: Guild, db: Db, preview: SavedPreview): Promise<Screen> {
  if (preview.status === 'stopped' || preview.status === 'running') {
    const earlier = await loadLatestPreview(db, preview, settings, 'ready');
    return stoppedScreen(preview.problem ?? 'interrupted', {
      resetsAt: nextReset(preview.startedAt),
      hasEarlier: earlier !== undefined,
    });
  }

  const [setup, turnedOn] = await Promise.all([loadSetup(db, guild.id), isTurnedOn(db, guild.id)]);
  const { messagesRead, daysBack, unreadChannelIds, channelIds } = preview;
  const state = {
    messagesRead,
    daysBack,
    unreadChannelIds,
    channelsRead: channelIds.length - unreadChannelIds.length,
    canLookAgain: canLookAgain(guild, preview, setup),
  };
  if (preview.status === 'nothing_found') return nothingScreen(state);
  const items = preview.items.filter(({ conversation }) => canShow(guild, conversation.channelId, setup));
  if (items.length === 0) {
    return state.canLookAgain ? outdatedScreen : stoppedScreen('limit_reached', { resetsAt: nextReset(preview.startedAt) });
  }
  return readyScreen({ ...state, items, isIncomplete: preview.problem !== null, isTurnedOn: turnedOn });
}

/** Whether what was said in a channel may be shown: it's watched, and the server's members can see it. */
export function canShow(guild: Guild, channelId: string, setup: Setup): boolean {
  return setup.watchedChannelIds.includes(channelId) && !findHistoryProblem(guild, channelId, setup.audienceRoleId);
}

/** Whether to offer making a new preview. If it would find the same, that would only cost money. */
export function canLookAgain(guild: Guild, preview: SavedPreview, setup: Setup): boolean {
  const { status, problem } = preview;
  // Counted from the start, because a run that goes past midnight UTC used up the day before.
  if (problem === 'limit_reached' && nextReset(preview.startedAt).getTime() > Date.now()) return false;
  return status === 'stopped' || problem !== null || isOutdated(guild, preview, setup);
}

/** Whether a complete preview may differ by now: it's a day old, or other channels can be read. */
export function isOutdated(guild: Guild, preview: SavedPreview, setup: Setup): boolean {
  const { channelIds, audienceRoleId, unreadChannelIds, items } = preview;
  return (
    Date.now() - (preview.finishedAt ?? preview.startedAt).getTime() >= settings.previewFreshMs ||
    audienceRoleId !== setup.audienceRoleId ||
    channelIds.length !== setup.watchedChannelIds.length ||
    channelIds.some((id) => !setup.watchedChannelIds.includes(id)) ||
    unreadChannelIds.some((id) => canShow(guild, id, setup)) ||
    (items.length > 0 && !items.some(({ conversation }) => canShow(guild, conversation.channelId, setup)))
  );
}
