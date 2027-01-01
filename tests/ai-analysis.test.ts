import { describe, expect, it, vi } from 'vitest';
import { analyzeCandidates, type AnalyzeOptions } from '../src/ai/analyze.js';
import type { AiBudget } from '../src/ai/budget.js';
import { countCost, createClaude, type Usage } from '../src/ai/claude.js';
import { settings } from '../src/config/settings.js';
import { createLogger } from '../src/logger.js';
import { prepareSample } from '../src/scripts/ai-sample-report.js';
import type { AiSample } from '../src/scripts/ai-samples.js';

const now = Date.UTC(2026, 0, 15, 12);

interface Sent {
  model: string;
  max_tokens: number;
  tools?: unknown;
  /** What the AI was asked, read back from the request */
  input: {
    find_conversations: boolean;
    known_conversations: { id: string; summary: string | null; last_messages: { text: string }[] }[];
    messages: { id: string; author: string; text: string }[];
    check_ids: string[];
  };
}
type Reply = object | string | Response | Error;

const reply = (text: string | object, changes: object = {}) =>
  Response.json({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: typeof text === 'string' ? text : JSON.stringify(text) }],
    usage: { input_tokens: 2_000, output_tokens: 400 },
    ...changes,
  });
const failure = (status: number, type: string, headers = {}, details = {}) =>
  Response.json({ type: 'error', error: { type, message: 'secret text', details } }, { status, headers });

/** Says that every message is one safe conversation, and that nobody answered. */
const agree = ({ input }: Sent, changes: object = {}) => ({
  conversations: input.find_conversations
    ? [
        {
          existing_id: input.known_conversations[0]?.id ?? null,
          message_ids: input.messages.map(({ id }) => id),
          summary: 'A made-up topic',
          opening: { message_id: input.messages[0]?.id, type: 'question' },
          safe_to_show: true,
          ...changes,
        },
      ]
    : [],
  answered_checks: input.check_ids.map((message_id) => ({
    message_id,
    summary: 'A made-up question',
    answered: false,
    wants_response: true,
    safe_to_show: true,
  })),
});

/** Uses the real library with a fake network, so nothing is ever sent. */
async function analyze(
  samples: AiSample[],
  answer: (sent: Sent, call: number) => Reply | Promise<Reply>,
  {
    budget,
    signal,
    onProgress,
    ...changes
  }: Partial<AnalyzeOptions> & {
    budget?: AiBudget;
    aiTimeoutMs?: number;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
  } = {},
) {
  const sent: Sent[] = [];
  const costs: Usage[] = [];
  const logs: string[] = [];
  const options = { ...settings, aiRetryDelayMs: 1, ...changes };
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const body = JSON.parse(init?.body as string) as Sent & { messages: { content: string }[] };
    const request = { ...body, input: JSON.parse(body.messages[0]?.content ?? '') as Sent['input'] };
    sent.push(request);
    const waitForAbort = new Promise<never>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
    const result = await Promise.race([answer(request, sent.length), waitForAbort]);
    if (result instanceof Error) throw result;
    return result instanceof Response ? result : reply(result);
  });
  const tools = {
    client: createClaude('secret-key', options, fetch),
    budget: budget ?? {
      reserve: (_purpose, most) => {
        const index = costs.push(most) - 1;
        return Promise.resolve({ settle: (actual) => Promise.resolve(void (costs[index] = actual)) });
      },
    },
    logger: createLogger('debug', { write: (line) => void logs.push(line) }),
    signal,
  };

  // Each sample gets its own channel.
  const prepared = samples.map((sample, index) => {
    const { candidates, channels } = prepareSample(sample, now);
    const rename = JSON.stringify({ candidates, channels }).replaceAll('"sample"', `"channel-${index}"`).replaceAll('"0-', `"${index}-`);
    return JSON.parse(rename) as { candidates: typeof candidates; channels: typeof channels };
  });
  const analysis = await analyzeCandidates(
    {
      conversations: prepared.flatMap(({ candidates }) => candidates.conversations),
      newcomers: prepared.flatMap(({ candidates }) => candidates.newcomers),
      questions: prepared.flatMap(({ candidates }) => candidates.questions),
    },
    prepared.flatMap(({ channels }) => channels),
    tools,
    options,
    onProgress,
  );
  return { analysis, sent, costs, logs: logs.join('') };
}

const talk = (count = 6): AiSample => ({
  title: 'talk',
  lines: Array.from({ length: count }, (_, i) => ({ from: i % 2 ? 'ana' : 'ben', text: `secret text about the garden ${i}` })),
});
const ignored: AiSample = { title: 'ignored', newcomers: ['mia'], lines: [{ from: 'mia', text: 'secret text, hello' }] };

describe('one call', () => {
  it('returns a checked conversation with its link and what the call cost', async () => {
    const { analysis, sent, costs } = await analyze([talk()], (request) => agree(request));
    expect(analysis).toMatchObject({
      conversations: [{ summary: 'A made-up topic', safeToShow: true, link: { messageId: '0-0', type: 'question' } }],
      failures: [],
    });
    expect(analysis.conversations[0]?.messages).toHaveLength(6);
    expect(costs).toEqual([{ tokensIn: 2_000, tokensOut: 400, costUsd: expect.closeTo(0.0004, 8) as number }]);
    expect(sent[0]).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: settings.aiMaxTokensOut });
    expect(sent[0]?.tools).toBeUndefined();
  });

  it('drops made-up message IDs', async () => {
    const { analysis } = await analyze([talk()], (request) =>
      agree(request, { message_ids: ['m1', 'm2', 'm77'], opening: { message_id: 'm77', type: 'invite' } }),
    );
    expect(analysis.conversations[0]?.messages.map(({ id }) => id)).toEqual(['0-0', '0-1']);
    expect(analysis.conversations[0]?.link).toEqual({ messageId: '0-1', type: 'none' });
  });

  it('gives an unsafe conversation no link', async () => {
    const { analysis } = await analyze([talk()], (request) => agree(request, { safe_to_show: false }));
    expect(analysis.conversations).toMatchObject([{ safeToShow: false, link: undefined }]);
  });

  it('leaves out a topic that only one person wrote about', async () => {
    const { analysis } = await analyze([talk()], (request) => agree(request, { message_ids: ['m1', 'm3', 'm5'] }));
    expect(analysis).toMatchObject({ conversations: [], failures: [] });
  });
});

describe('broken replies', () => {
  const broken: [string, (sent: Sent) => Reply, string][] = [
    ['not JSON', () => 'secret text', 'broken_reply'],
    ['an empty reply', () => reply('', { content: [] }), 'broken_reply'],
    ['the wrong shape', () => ({ conversations: 'secret text' }), 'broken_reply'],
    ['cut off', (sent) => reply(agree(sent), { stop_reason: 'max_tokens' }), 'broken_reply'],
    ['a schema failure', (sent) => reply(agree(sent), { stop_reason: 'schema_enforcement_failed' }), 'broken_reply'],
    ['rate limited', () => failure(429, 'rate_limit_error'), 'call_failed'],
    ['overloaded', () => failure(529, 'overloaded_error'), 'call_failed'],
    ['a server error', () => failure(500, 'api_error'), 'call_failed'],
    ['no connection', () => new TypeError('fetch failed: secret text'), 'call_failed'],
    ['a web page instead of an answer', () => new Response('<html>secret text', { headers: { 'content-type': 'application/json' } }), 'call_failed'],
  ];

  it.each(broken)('tries once more after %s, then skips the batch', async (_, answer, reason) => {
    const { analysis, sent, logs } = await analyze([talk(), ignored], (request) => answer(request));
    expect(analysis).toEqual({ conversations: [], newcomers: [], questions: [], unsafeIds: new Set(), failures: [{ purpose: 'answer_check', reason }, { purpose: 'conversation', reason }] });
    expect(sent).toHaveLength(4);
    expect(logs).toContain('Skipped a batch');
    expect(logs).not.toContain('secret');
  });

  it.each(broken)('recovers when the second try works after %s', async (_, answer) => {
    const { analysis, sent } = await analyze([talk()], (request, call) => (call === 1 ? answer(request) : agree(request)));
    expect(analysis).toMatchObject({ conversations: [{ summary: 'A made-up topic' }], failures: [] });
    expect(sent).toHaveLength(2);
  });

  it('skips a refused batch without trying again', async () => {
    const { analysis, sent, costs } = await analyze([talk()], () => reply('', { stop_reason: 'refusal', content: [] }));
    expect(analysis.failures).toEqual([{ purpose: 'conversation', reason: 'refused' }]);
    expect(sent).toHaveLength(1);
    expect(costs[0]?.costUsd).toBeGreaterThan(0);
  });

  it('gives up on a reply that takes too long, and keeps the highest cost', async () => {
    const { analysis, sent, costs } = await analyze([talk()], () => new Promise(() => undefined), { aiTimeoutMs: 20 });
    expect(analysis.failures).toEqual([{ purpose: 'conversation', reason: 'call_failed' }]);
    expect(sent).toHaveLength(2);
    expect(costs).toHaveLength(2);
    for (const { tokensOut } of costs) expect(tokensOut).toBe(settings.aiMaxTokensOut);
  });

  it('counts failed calls that are not billed as free', async () => {
    const { costs } = await analyze([talk()], () => failure(500, 'api_error'));
    expect(costs.map(({ costUsd }) => costUsd)).toEqual([0, 0]);
  });

  it('does not wait when the service asks for a long pause', async () => {
    const { sent } = await analyze([talk()], () => failure(429, 'rate_limit_error', { 'retry-after': '3600' }));
    expect(sent).toHaveLength(1);
  });

  it('stops everything when the account is out of money', async () => {
    const outOfMoney = () => failure(429, 'rate_limit_error', {}, { error_code: 'enforced_spend_limit_reached' });
    const { analysis, sent } = await analyze([talk(), talk()], outOfMoney, { aiCallsAtOnce: 1 });
    expect(analysis.failures).toEqual([{ purpose: 'conversation', reason: 'unavailable' }]);
    expect(sent).toHaveLength(1);
  });

  it('never lets a second try take back that a conversation is unsafe', async () => {
    const answer = (request: Sent, call: number) => {
      const [first] = agree(request, { message_ids: ['m1', 'm2'], safe_to_show: call > 1 }).conversations;
      const second = { ...first, message_ids: ['m3', 'm4'], opening: { message_id: null, type: 'none' }, safe_to_show: true };
      return { conversations: [first, { ...second, summary: call === 1 ? 'What User 1 thinks' : 'Another topic' }], answered_checks: [] };
    };
    const { analysis, sent } = await analyze([talk()], answer);
    expect(sent).toHaveLength(2);
    expect(analysis.conversations.map(({ safeToShow, link }) => [safeToShow, link !== undefined])).toEqual([[false, false], [true, true]]);
  });

  it('stops everything when the key is refused', async () => {
    const { analysis, sent, logs } = await analyze([talk(), talk(), talk()], () => failure(401, 'authentication_error'), { aiCallsAtOnce: 1 });
    expect(analysis.failures).toEqual([{ purpose: 'conversation', reason: 'unavailable' }]);
    expect(sent).toHaveLength(1);
    expect(logs).toContain('authentication_error');
    expect(logs).not.toContain('secret');
  });

  it('asks again for a summary that names someone, then drops only that conversation', async () => {
    const answer = (request: Sent) => {
      const [first] = agree(request, { message_ids: ['m1', 'm2'] }).conversations;
      const second = { ...first, message_ids: ['m3', 'm4'], opening: { message_id: null, type: 'none' }, summary: 'What User 1 thinks' };
      return { conversations: [first, second], answered_checks: [] };
    };
    const { analysis, sent } = await analyze([talk()], answer);
    expect(sent).toHaveLength(2);
    expect(analysis.conversations.map(({ messages }) => messages[0]?.id)).toEqual(['0-0']);
    expect(analysis.failures).toEqual([]);
  });
});

describe('a long conversation', () => {
  const parts = { aiBatchMessages: 10 };

  it('is sent in parts, each with what was found so far', async () => {
    const { analysis, sent } = await analyze(
      [talk(30)],
      (request, call) => agree(request, { summary: `Topic ${call}`, ...(call === 3 && { opening: { message_id: null, type: 'none' } }) }),
      parts,
    );
    const known = sent.map(({ input }) => input.known_conversations);
    expect(known).toMatchObject([[], [{ id: 'c1', summary: 'Topic 1' }], [{ id: 'c1', summary: 'Topic 2' }]]);
    expect(known[2]?.[0]?.last_messages.map(({ text }) => text.split(' ').at(-1))).toEqual(['16', '17', '18', '19']);
    expect(analysis.conversations).toMatchObject([{ summary: 'Topic 3', opening: null, link: { messageId: '0-29', type: 'none' } }]);
    expect(analysis.conversations[0]?.messages).toHaveLength(30);
  });

  it.each([1, 2, 3])('is not safe to show when only part %i is unsafe', async (unsafe) => {
    const { analysis } = await analyze([talk(30)], (request, call) => agree(request, { safe_to_show: call !== unsafe }), parts);
    expect(analysis.conversations).toMatchObject([{ safeToShow: false, link: undefined }]);
  });

  it('is left out when one part fails', async () => {
    const { analysis } = await analyze([talk(30)], (request, call) => (call > 1 ? 'broken' : agree(request)), parts);
    expect(analysis).toMatchObject({ conversations: [], failures: [{ purpose: 'conversation', reason: 'broken_reply' }] });
  });
});

describe('answer checks', () => {
  it('returns the verdict for each message', async () => {
    const { analysis, sent } = await analyze([ignored], (request) => agree(request));
    expect(sent[0]?.input).toMatchObject({ find_conversations: false, check_ids: ['m1'] });
    expect(analysis.newcomers).toMatchObject([{ answered: false, wantsResponse: true, message: { authorId: 'mia' } }]);
  });

  it('sends an answer that came after the conversation ended', async () => {
    const late: AiSample = {
      ...ignored,
      lines: [...ignored.lines, { from: 'ana', text: 'welcome to the garden', after: 5 * 60 }],
    };
    const { sent } = await analyze([late], (request) => agree(request));
    expect(sent[0]?.input.messages.map(({ text }) => text)).toEqual(['secret text, hello', 'welcome to the garden']);
  });

  it('never flag someone whose answer may be in a message that was too long to send', async () => {
    const long = Array.from({ length: 12 }, (_, i) => ({ from: i % 2 ? 'ana' : 'ben', text: '語'.repeat(2_000) }));
    const { analysis } = await analyze([{ ...ignored, lines: [...ignored.lines, ...long] }], (request) => agree(request));
    expect(analysis.newcomers).toMatchObject([{ answered: true }]);
  });

  it.each([true, false])('and conversations agree on what is unsafe (found in the check: %s)', async (inCheck) => {
    const both: AiSample = { title: 'both', newcomers: ['mia'], lines: [...ignored.lines, ...talk(4).lines] };
    const { analysis } = await analyze([both], (request) => {
      const safe = request.input.find_conversations === inCheck;
      const answer = agree(request, { safe_to_show: safe });
      return { ...answer, answered_checks: answer.answered_checks.map((check) => ({ ...check, safe_to_show: safe })) };
    });
    expect(analysis.newcomers).toMatchObject([{ safeToShow: false }]);
    expect(analysis.conversations).toMatchObject([{ safeToShow: false, link: undefined }]);
  });

  it('come before conversations', async () => {
    const { sent } = await analyze([talk(), ignored], (request) => agree(request), { aiCallsAtOnce: 1 });
    expect(sent.map(({ input }) => input.find_conversations)).toEqual([false, true]);
  });
});

describe('the spending limit', () => {
  it('stops new calls and keeps what is finished', async () => {
    let calls = 0;
    const budget: AiBudget = {
      reserve: () => Promise.resolve(++calls > 1 ? undefined : { settle: () => Promise.resolve() }),
    };
    const { analysis, sent, logs } = await analyze([talk(), talk(), talk()], (request) => agree(request), { budget, aiCallsAtOnce: 1 });
    expect(sent).toHaveLength(1);
    expect(analysis.conversations).toHaveLength(1);
    expect(analysis.failures).toEqual([{ purpose: 'conversation', reason: 'limit_reached' }]);
    expect(logs.match(/Reached the AI spending limit/g)).toHaveLength(1);
  });

  it('makes no call when the limit cannot be checked', async () => {
    const budget: AiBudget = { reserve: () => Promise.reject(new Error('database down')) };
    const { analysis, sent } = await analyze([talk()], (request) => agree(request), { budget });
    expect(sent).toEqual([]);
    expect(analysis.failures).toEqual([{ purpose: 'conversation', reason: 'unavailable' }]);
  });

  it('keeps the reply when its cost cannot be saved', async () => {
    const budget: AiBudget = {
      reserve: () => Promise.resolve({ settle: () => Promise.reject(new Error('database down')) }),
    };
    const { analysis } = await analyze([talk()], (request) => agree(request), { budget });
    expect(analysis.conversations).toHaveLength(1);
  });

  it('reserves more than any call can cost', async () => {
    const reserved: Usage[] = [];
    const budget: AiBudget = {
      reserve: (_purpose, most) => {
        reserved.push(most);
        return Promise.resolve(undefined);
      },
    };
    const emoji: AiSample = { title: 'emoji', lines: talk(100).lines.map((line) => ({ ...line, text: `${line.text} ${'🌱'.repeat(100)}` })) };
    await analyze([emoji], (request) => agree(request), { budget });
    // Stays under the price step. All calls running at once may hold at most half of the daily limit,
    // or a second preview on the same day could be refused while there is money left.
    expect(reserved[0]?.tokensIn).toBeGreaterThan(100 * 400);
    expect(reserved[0]?.tokensIn).toBeLessThan(100_000);
    expect(reserved[0]?.costUsd).toBeLessThan(settings.aiDailyLimitUsd / settings.aiCallsAtOnce / 2);
  });
});

it('charges the higher price for the whole call above 100,000 tokens', () => {
  expect(countCost(100_000, 1_000, false).costUsd).toBeCloseTo(0.0105, 8);
  expect(countCost(100_001, 1_000, false).costUsd).toBeCloseTo(0.0525, 5);
  expect(countCost(100_000, 1_000, true).costUsd).toBeCloseTo(0.01155, 8);
});

describe('a time limit for everything', () => {
  it('returns what is ready, starts nothing new, and still saves what a running call cost', async () => {
    const limit = new AbortController();
    let answerLate = () => {};
    const late = new Promise<void>((resolve) => (answerLate = resolve));
    const { analysis, sent, costs } = await analyze(
      [ignored, talk(), talk(), talk()],
      async (request) => {
        if (request.input.check_ids.length > 0) return agree(request);
        setTimeout(() => limit.abort(), 20);
        await late;
        return agree(request);
      },
      { signal: limit.signal, aiCallsAtOnce: 2 },
    );
    expect(analysis.newcomers).toHaveLength(1);
    expect(analysis.conversations).toEqual([]);
    expect(analysis.failures).toEqual(Array(3).fill({ purpose: 'conversation', reason: 'out_of_time' }));
    expect(sent).toHaveLength(3);

    const reserved = costs.at(-1)?.costUsd;
    answerLate();
    await vi.waitFor(() => expect(costs.at(-1)?.costUsd).toBeLessThan(reserved ?? 0));
    expect(sent).toHaveLength(3);
    expect(analysis.conversations).toEqual([]);
    expect(analysis.failures).toHaveLength(3);
  });

  it('doesn’t start the next part of a long conversation, or a second try', async () => {
    const limit = new AbortController();
    const long = await analyze([talk(150)], (request) => (limit.abort(), agree(request)), { signal: limit.signal });
    expect(long.sent).toHaveLength(1);
    const again = new AbortController();
    const retried = await analyze([talk()], () => (again.abort(), 'not JSON'), { signal: again.signal });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(retried.sent).toHaveLength(1);
  });

  it('reports how far it is', async () => {
    const onProgress = vi.fn();
    await analyze([talk(), talk()], (request) => agree(request), { onProgress });
    expect(onProgress.mock.calls).toEqual([[0, 2], [1, 2], [2, 2]]);
  });
});
