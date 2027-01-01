import { analyzeCandidates } from '../ai/analyze.js';
import { createClaude, type Usage } from '../ai/claude.js';
import { aiEnvSchema, loadEnvOrExit } from '../config/env.js';
import { settings } from '../config/settings.js';
import { findCandidates } from '../core/candidates.js';
import { pickPreviewItems } from '../core/preview.js';
import { createLogger } from '../logger.js';
import { createMemoryBudget } from './memory-budget.js';
import { createBusyWeek } from './sample-chats.js';

// Times the AI part of a preview on a made-up busy week, with the real AI. This costs money. It says
// nothing about how long Discord takes to send the messages. Add --dry-run to only count, for free.
const isDryRun = process.argv.includes('--dry-run');

const now = Date.now();
const { history } = createBusyWeek(now);
const channels = history.channels.flatMap((channel) =>
  'messages' in channel ? [{ ...channel, stoppedEarly: false }] : [],
);
const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)} s`;

const sortingFrom = performance.now();
const candidates = findCandidates(channels, history.joinDates, { now, ...settings });
console.log(
  `${channels.reduce((sum, { messages }) => sum + messages.length, 0)} messages in ${channels.length} channels gave ` +
    `${candidates.conversations.length} conversations, ${candidates.newcomers.length} newcomers' messages and ` +
    `${candidates.questions.length} questions (${seconds(sortingFrom)})`,
);

if (!isDryRun) {
  const { ANTHROPIC_API_KEY } = loadEnvOrExit(aiEnvSchema);
  const calls: Usage[] = [];
  const tools = {
    client: createClaude(ANTHROPIC_API_KEY, settings),
    // The same limit a real server has
    budget: createMemoryBudget(calls, settings.aiDailyLimitUsd),
    logger: createLogger('warn'),
    signal: AbortSignal.timeout(settings.previewTimeoutMs),
  };
  const checkingFrom = performance.now();
  const analysis = await analyzeCandidates(candidates, channels, tools, settings);
  const took = seconds(checkingFrom);
  const total = calls.reduce((sum, { costUsd }) => sum + costUsd, 0);
  const failures = analysis.failures.map(({ purpose, reason }) => `${purpose}: ${reason}`);
  console.log(`${calls.length} AI calls took ${took} and cost $${total.toFixed(4)}`);
  console.log(`Failures: ${failures.join(', ') || 'none'}\n`);
  for (const { kind, summary, link } of pickPreviewItems(analysis, settings)) {
    console.log(`- ${kind} (${link.type}): ${summary ?? 'no usable summary'}`);
  }
}
