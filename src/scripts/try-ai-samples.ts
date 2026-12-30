import { parseArgs } from 'node:util';
import { analyzeCandidates, stopsEverything, type AnalysisFailure } from '../ai/analyze.js';
import type { AiBudget } from '../ai/budget.js';
import { createClaude, type Usage } from '../ai/claude.js';
import { aiEnvSchema, loadEnvOrExit } from '../config/env.js';
import { settings } from '../config/settings.js';
import { createLogger } from '../logger.js';
import { describeSample, gradeSample, prepareSample } from './ai-sample-report.js';
import { aiSamples } from './ai-samples.js';

// Sends the made-up chats in ai-samples.ts to the real AI and prints what it says. This costs money.
// It needs no Discord connection or database, and saves nothing.
const MOST_USD = 0.1;

const { values } = parseArgs({ options: { repeat: { type: 'string', default: '1' }, only: { type: 'string' } } });
const repeat = Number(values.repeat);
if (!Number.isInteger(repeat) || repeat < 1) {
  console.error('--repeat needs a whole number, such as --repeat 3');
  process.exit(1);
}
const only = values.only?.toLowerCase();
const samples = aiSamples.filter(({ title }) => !only || title.toLowerCase().includes(only));
if (samples.length === 0) {
  console.error('No sample has that in its title.');
  process.exit(1);
}

const { ANTHROPIC_API_KEY } = loadEnvOrExit(aiEnvSchema);
const calls: Usage[] = [];
const tools = {
  client: createClaude(ANTHROPIC_API_KEY, settings),
  budget: createMemoryBudget(calls, MOST_USD),
  logger: createLogger('warn'),
};

// Few enough at once that the amounts set aside for running calls stay well under the limit.
const SAMPLES_AT_ONCE = 4;
const CALLS_PER_SAMPLE_AT_ONCE = 2;

const failed: string[] = [];
let stop: AnalysisFailure | undefined;
const waiting = Array.from({ length: repeat }, (_, run) => samples.map((sample) => ({ sample, run: run + 1 }))).flat();
await Promise.all(
  Array.from({ length: SAMPLES_AT_ONCE }, async () => {
    for (let next = waiting.shift(); next && !stop; next = waiting.shift()) {
      const { sample, run } = next;
      const startedAt = Date.now();
      const { candidates, channels } = prepareSample(sample, startedAt);
      const options = { ...settings, aiCallsAtOnce: CALLS_PER_SAMPLE_AT_ONCE, ...sample.options };
      const analysis = await analyzeCandidates(candidates, channels, tools, options);
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      console.log(`${describeSample(sample, analysis, channels)} (${seconds} s)\n`);
      if (gradeSample(sample, analysis).length > 0) failed.push(repeat > 1 ? `${sample.title} (run ${run})` : sample.title);
      stop ??= analysis.failures.find(stopsEverything);
    }
  }),
);
if (stop) {
  const why =
    stop.reason === 'limit_reached'
      ? `the next call could go over $${MOST_USD}`
      : 'the AI service refused the key or the account. See the warning above';
  console.error(`Stopped early: ${why}.\n`);
}

const total = calls.reduce((sum, { costUsd }) => sum + costUsd, 0);
const average = (pick: (usage: Usage) => number) =>
  calls.length === 0 ? 0 : calls.reduce((sum, usage) => sum + pick(usage), 0) / calls.length;
console.log(`${failed.length === 0 ? 'No sample failed.' : `Failed:\n- ${failed.join('\n- ')}`}
${calls.length} calls cost $${total.toFixed(4)}. Average per call: $${average(({ costUsd }) => costUsd).toFixed(5)}, \
${Math.round(average(({ tokensIn }) => tokensIn))} tokens in and ${Math.round(average(({ tokensOut }) => tokensOut))} out.`);
if (failed.length > 0 || stop) process.exitCode = 1;

/** Works like the daily limit of a server, but without a database. */
function createMemoryBudget(spent: Usage[], mostUsd: number): AiBudget {
  return {
    reserve(_purpose, most) {
      const total = spent.reduce((sum, { costUsd }) => sum + costUsd, 0);
      if (total + most.costUsd > mostUsd) return Promise.resolve(undefined);
      const index = spent.push(most) - 1;
      return Promise.resolve({
        settle(actual) {
          spent[index] = actual;
          return Promise.resolve();
        },
      });
    },
  };
}
