import type { Logger } from 'pino';
import type { AiBudget, AiPurpose } from './budget.js';
import { AiCallError, type AiClient, type AiReply } from './claude.js';
import { buildPrompt, type AiBatch, type Labels } from './prompt.js';
import { checkReply, combineCarefully, type BatchResult, type SummaryLimits } from './reply.js';

export interface AiTools {
  client: AiClient;
  budget: AiBudget;
  logger: Logger;
  /** Once this is aborted, no more calls start. Running ones finish, so their real cost is saved. */
  signal?: AbortSignal;
}

export interface BatchOptions extends SummaryLimits {
  aiRetryDelayMs: number;
  aiRetryDelayMaxMs: number;
}

/** "limit_reached" and "unavailable" mean that no other call can work either right now. */
export type BatchFailure = 'broken_reply' | 'refused' | 'call_failed' | 'limit_reached' | 'unavailable';

export type BatchOutcome = { ok: true; result: BatchResult } | { ok: false; reason: BatchFailure };

/**
 * Sends one batch to the AI and returns its checked reply. A failed call or an unusable reply gets
 * one more try. Never throws, and never logs what was sent or received.
 */
export async function analyzeBatch(
  batch: AiBatch,
  purpose: AiPurpose,
  labels: Labels,
  tools: AiTools,
  options: BatchOptions,
): Promise<BatchOutcome> {
  const { client, logger, signal } = tools;
  const prompt = buildPrompt(batch, labels);
  const most = client.estimateMost(prompt);
  /** Usable, but missing a summary */
  let fallback: BatchResult | undefined;
  let reason: BatchFailure = 'broken_reply';

  for (const isLastTry of [false, true]) {
    if (isLastTry && signal?.aborted) break;
    const attempt = await callOnce(() => client.ask(prompt), purpose, most, tools);
    if (!attempt.ok) {
      reason = attempt.reason;
      if (!attempt.canRetry || (attempt.waitMs ?? 0) > options.aiRetryDelayMaxMs) break;
      if (!isLastTry) await new Promise((resolve) => setTimeout(resolve, attempt.waitMs ?? options.aiRetryDelayMs));
      continue;
    }

    const { outcome, text } = attempt.reply;
    if (outcome === 'refused') {
      // The same request would most likely be refused again.
      reason = 'refused';
      fallback = undefined;
      break;
    }
    const checked =
      outcome === 'finished'
        ? checkReply(text, prompt, batch, options)
        : ({ ok: false, problem: 'incomplete' } as const);
    if (checked.ok) {
      const result = fallback ? combineCarefully(fallback, checked.result) : checked.result;
      if (!checked.summaryMissing) return { ok: true, result };
      fallback = result;
    } else {
      reason = 'broken_reply';
    }
    logger.warn({ purpose, problem: checked.ok ? 'unusable summary' : checked.problem, isLastTry }, 'Bad AI reply');
  }

  if (fallback) return { ok: true, result: fallback };
  logger.warn({ purpose, reason, messages: batch.messages.length }, 'Skipped a batch of messages');
  return { ok: false, reason };
}

type Attempt =
  | { ok: true; reply: AiReply }
  | { ok: false; reason: BatchFailure; canRetry: boolean; waitMs?: number };

/** Makes one call and records what it cost. */
async function callOnce(
  ask: () => Promise<AiReply>,
  purpose: AiPurpose,
  most: AiReply['usage'],
  { budget, logger }: AiTools,
): Promise<Attempt> {
  let reservation;
  try {
    reservation = await budget.reserve(purpose, most);
  } catch (error) {
    logger.error({ err: error }, 'Could not check the AI spending limit, so the AI was not called');
    return { ok: false, reason: 'unavailable', canRetry: false };
  }
  if (!reservation) return { ok: false, reason: 'limit_reached', canRetry: false };

  const settle = async (usage: AiReply['usage']) => {
    try {
      await reservation.settle(usage);
    } catch (error) {
      // The reserved amount stays, which is more than the real cost.
      logger.error({ err: error }, 'Could not save what an AI call cost');
    }
  };

  try {
    const reply = await ask();
    await settle(reply.usage);
    logger.info({ purpose, outcome: reply.outcome, ...reply.usage }, 'AI call');
    return { ok: true, reply };
  } catch (error) {
    if (!(error instanceof AiCallError)) {
      logger.error({ err: error }, 'AI call failed');
      return { ok: false, reason: 'call_failed', canRetry: false };
    }
    const { status, requestId, canRetry, affectsAllCalls, isFree, retryAfterMs } = error.details;
    if (isFree) await settle({ tokensIn: 0, tokensOut: 0, costUsd: 0 });
    logger.warn({ purpose, code: error.code, status, requestId, costUsd: isFree ? 0 : most.costUsd }, 'AI call failed');
    return { ok: false, reason: affectsAllCalls ? 'unavailable' : 'call_failed', canRetry, waitMs: retryAfterMs };
  }
}
