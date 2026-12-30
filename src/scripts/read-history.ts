import { settings } from '../config/settings.js';
import { loadHistory } from '../discord/message-history.js';
import { runOnServer } from './connect.js';
import { describeHistory } from './history-report.js';

// Reads the watched channels of one server and prints a count for each. Saves nothing.
await runOnServer('history', async (guild, db, logger) => {
  console.log(`Reading ${guild.name}…\n`);
  const start = performance.now();
  const history = await loadHistory(guild, db, logger);
  if (history.channels.length === 0) {
    console.log('No channels are watched yet. Run /setup in the server first.');
    return;
  }
  const days = settings.historyLookbackMs / (24 * 60 * 60 * 1000);
  const channelName = (id: string) => guild.channels.cache.get(id)?.name ?? id;
  console.log(describeHistory(history, { days, channelName }));
  console.log(`Took ${((performance.now() - start) / 1000).toFixed(1)} seconds`);
});
