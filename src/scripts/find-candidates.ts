import { settings } from '../config/settings.js';
import type { ChatMessage } from '../core/chat-message.js';
import { findCandidates } from '../core/candidates.js';
import { loadHistory, type ServerHistory } from '../discord/message-history.js';
import { describeCandidates } from './candidate-report.js';
import { runOnServer } from './connect.js';
import { describeHistory } from './history-report.js';
import { createSampleWeek } from './sample-chats.js';

// Prints the conversations and messages most worth a look in one server, or in a made-up week.
// Prints links instead of message text, and saves nothing.
if (process.argv[2] === '--sample') {
  const now = Date.now();
  const { history, titleOf } = createSampleWeek(now);
  console.log('A made-up week. Read the chats in src/scripts/sample-chats.ts.\n');
  print(history, now, { channelName: (id) => id, linkTo: titleOf });
} else {
  await runOnServer('candidates', async (guild, db, logger) => {
    console.log(`Reading ${guild.name}…\n`);
    const now = Date.now();
    const history = await loadHistory(guild, db, logger);
    if (history.channels.length === 0) {
      console.log('No channels are watched yet. Run /setup in the server first.');
      return;
    }
    print(history, now, {
      channelName: (id) => guild.channels.cache.get(id)?.name ?? id,
      linkTo: ({ channelId, id }) => `https://discord.com/channels/${guild.id}/${channelId}/${id}`,
    });
  });
}

function print(
  history: ServerHistory,
  now: number,
  names: { channelName: (id: string) => string; linkTo: (message: ChatMessage) => string },
) {
  const channels = history.channels.flatMap((channel) =>
    'messages' in channel ? [{ ...channel, stoppedEarly: channel.stoppedBy !== undefined }] : [],
  );
  const candidates = findCandidates(channels, history.joinDates, { now, ...settings });
  console.log(describeHistory(history, { days: settings.historyLookbackMs / (24 * 60 * 60 * 1000), ...names }));
  console.log(`\n${describeCandidates(candidates, { limit: 10, ...names })}`);
}
