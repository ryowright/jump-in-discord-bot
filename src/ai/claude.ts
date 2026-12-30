import Anthropic, { APIConnectionError, APIError } from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { AiPrompt } from './prompt.js';
import { replyFormat } from './reply.js';

const MODEL = 'claude-haiku-5-5';

/** Dollars per token. A long prompt makes the whole call cost more. */
const PRICES = { in: 0.1 / 1e6, out: 0.5 / 1e6 };
const LONG_PROMPT_TOKENS = 100_000;
const LONG_PROMPT_FACTOR = 5;
/** For accounts set to run the AI only in the US */
const US_ONLY_FACTOR = 1.1;
/** Room for what the service adds to a prompt, such as the reply format */
const EXTRA_TOKENS_IN = 3_000;

export interface Usage {
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface AiReply {
  /** Only a "finished" reply can be read */
  outcome: 'finished' | 'incomplete' | 'refused';
  text: string;
  usage: Usage;
}

/** What went wrong with a call. Holds nothing that was sent or received, so it's safe to log. */
export class AiCallError extends Error {
  override name = 'AiCallError';

  constructor(
    /** Such as "rate_limit_error" or "timeout" */
    readonly code: string,
    readonly details: {
      status?: number;
      requestId?: string;
      canRetry: boolean;
      /** True when every other call would fail too, such as when the key is wrong */
      affectsAllCalls: boolean;
      /** False when the call may have been paid for */
      isFree: boolean;
      retryAfterMs?: number;
    },
  ) {
    super(`The AI service failed: ${code}`);
  }
}

/** The one place that talks to an AI service. To change the model, change this file. */
export interface AiClient {
  /** The most a call can cost */
  estimateMost(prompt: AiPrompt): Usage;
  /** Makes one attempt. Throws an AiCallError if there is no reply. */
  ask(prompt: AiPrompt): Promise<AiReply>;
}

export function createClaude(
  apiKey: string,
  options: { aiTimeoutMs: number; aiMaxTokensOut: number },
  fetch?: typeof globalThis.fetch,
): AiClient {
  const client = new Anthropic({
    apiKey,
    // The library would otherwise also pick up a sign-in or address from the environment.
    authToken: null,
    baseURL: 'https://api.anthropic.com',
    timeout: options.aiTimeoutMs,
    // Every attempt has to count toward the daily limit, so the caller retries.
    maxRetries: 0,
    // Its debug log prints whole requests, with everyone's messages.
    logLevel: 'off',
    fetch,
  });

  return {
    estimateMost({ system, content }) {
      // A token is at least one byte.
      const tokensIn = Buffer.byteLength(system) + Buffer.byteLength(content) + EXTRA_TOKENS_IN;
      return countCost(tokensIn, options.aiMaxTokensOut, true);
    },
    async ask({ system, content }) {
      try {
        const { stop_reason, content: blocks, usage } = await client.messages.create({
          model: MODEL,
          max_tokens: options.aiMaxTokensOut,
          thinking: { type: 'adaptive' },
          output_config: { effort: 'medium', format: zodOutputFormat(replyFormat) },
          system,
          messages: [{ role: 'user', content }],
        });
        const tokensIn =
          usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
        return {
          outcome: stop_reason === 'end_turn' ? 'finished' : stop_reason === 'refusal' ? 'refused' : 'incomplete',
          text: blocks.flatMap((block) => (block.type === 'text' ? block.text : [])).join(''),
          usage: countCost(tokensIn, usage.output_tokens, usage.inference_geo === 'us'),
        };
      } catch (error) {
        throw describeError(error);
      }
    },
  };
}

export function countCost(tokensIn: number, tokensOut: number, isUsOnly: boolean): Usage {
  const factor = (tokensIn > LONG_PROMPT_TOKENS ? LONG_PROMPT_FACTOR : 1) * (isUsOnly ? US_ONLY_FACTOR : 1);
  return { tokensIn, tokensOut, costUsd: factor * (tokensIn * PRICES.in + tokensOut * PRICES.out) };
}

function describeError(error: unknown): AiCallError {
  if (error instanceof APIError && typeof error.status === 'number') {
    const status: number = error.status;
    const isOutOfMoney = error.errorCode?.endsWith('spend_limit_reached') ?? false;
    return new AiCallError(error.type ?? 'unknown_error', {
      status,
      requestId: error.requestID ?? undefined,
      canRetry: !isOutOfMoney && (status === 408 || status === 409 || status === 429 || status >= 500),
      affectsAllCalls: [401, 402, 403, 404].includes(status) || isOutOfMoney,
      // A call that timed out on their side may have been paid for.
      isFree: error.type !== 'timeout_error',
      retryAfterMs: readRetryAfter(error.headers),
    });
  }
  // The service may have finished a call whose reply never arrived.
  const code = error instanceof APIConnectionError ? 'no_reply' : 'unreadable_reply';
  return new AiCallError(code, { canRetry: true, affectsAllCalls: false, isFree: false });
}

function readRetryAfter(headers: unknown): number | undefined {
  const seconds = headers instanceof Headers ? Number(headers.get('retry-after') ?? NaN) : NaN;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}
