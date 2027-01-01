import { groupChecks, splitIntoBatches, type CheckBatch } from '../core/batches.js';
import { hasSubstance, type Candidates, type ChannelMessages, type RankedConversation } from '../core/candidates.js';
import type { ChatMessage } from '../core/chat-message.js';
import { chooseLink, type Link, type Opening } from '../core/link.js';
import { countPoints, type Points } from '../core/score.js';
import type { AiPurpose } from './budget.js';
import { analyzeBatch, type AiTools, type BatchFailure, type BatchOptions } from './analyze-batch.js';
import { Labels } from './prompt.js';
import type { AnswerCheck, FoundConversation } from './reply.js';

export interface AnalyzedConversation {
  channelId: string;
  /** Oldest first */
  messages: ChatMessage[];
  /** Never missing when it's safe to show */
  summary: string | null;
  opening: Opening | null;
  /** Never show a conversation, its summary or its link when this is false */
  safeToShow: boolean;
  /** Missing when it isn't safe to show */
  link: Link | undefined;
  points: Points;
}

export interface AnalyzedMessage extends Omit<AnswerCheck, 'messageId'> {
  message: ChatMessage;
}

export interface AnalysisFailure {
  purpose: AiPurpose;
  reason: BatchFailure | 'out_of_time';
}

export interface Analysis {
  /** Most points first, including those that aren't safe to show */
  conversations: AnalyzedConversation[];
  /** Newcomers' messages, including those that were answered or don't want a response */
  newcomers: AnalyzedMessage[];
  questions: AnalyzedMessage[];
  /** Messages that must never be shown, including every message of an unsafe conversation */
  unsafeIds: ReadonlySet<string>;
  /** Why candidates are missing from the lists above. Empty when the AI looked at all of them */
  failures: AnalysisFailure[];
}

export interface AnalyzeOptions extends BatchOptions {
  aiConversations: number;
  aiChecksPerList: number;
  aiBatchMessages: number;
  aiBatchBytes: number;
  aiBatchesPerConversation: number;
  aiLastMessages: number;
  aiChecksPerBatch: number;
  aiCallsAtOnce: number;
  checkMessagesBefore: number;
  checkMessagesAfter: number;
  checkAnswerMs: number;
  openingExpiresAfter: number;
  scoredMessagesPerPerson: number;
  substanceWords: number;
  peopleWithSubstance: number;
}

/**
 * Asks the AI about the best candidates. What it couldn't look at is left out, so a failure never
 * shows something unchecked or says that someone was ignored. The result holds message text.
 *
 * When `tools.signal` is aborted, it returns what is ready without waiting for calls that are running.
 *
 * @param channels The messages the candidates were found in
 */
export async function analyzeCandidates(
  candidates: Candidates,
  channels: readonly ChannelMessages[],
  tools: AiTools,
  options: AnalyzeOptions,
  onProgress: (done: number, total: number) => void = () => {},
): Promise<Analysis> {
  const messagesIn = new Map(channels.map(({ channelId, messages }) => [channelId, messages]));
  const authors = new Map(channels.flatMap(({ messages }) => messages.map(({ id, authorId }) => [id, authorId])));
  const pick = (list: Candidates['newcomers']) => list.slice(0, options.aiChecksPerList).map(({ message }) => message);
  const newcomers = pick(candidates.newcomers);
  const questions = pick(candidates.questions);

  const conversations: AnalyzedConversation[] = [];
  const checks = new Map<string, AnswerCheck>();
  const failures: AnalysisFailure[] = [];

  // People who may have been ignored come first, in case the spending limit is close.
  const jobs: Job[] = [
    ...groupChecks([...newcomers, ...questions], messagesIn, options).map((batch) => ({
      purpose: 'answer_check' as const,
      async run() {
        const result = await checkAnswers(batch, tools, options);
        if (isOver) return;
        if (Array.isArray(result)) result.forEach((check) => checks.set(check.messageId, check));
        else failures.push({ purpose: 'answer_check', reason: result.failure });
      },
    })),
    ...candidates.conversations.slice(0, options.aiConversations).map((candidate) => ({
      purpose: 'conversation' as const,
      async run() {
        const result = await analyzeConversation(candidate, authors, tools, options);
        if (isOver) return;
        if (Array.isArray(result)) conversations.push(...result);
        else failures.push({ purpose: 'conversation', reason: result.failure });
      },
    })),
  ];
  /** Set once time is up, because jobs that are still running can't change the result anymore */
  let isOver = false;
  const unfinished = new Set(jobs);
  const report = () => onProgress(jobs.length - unfinished.size, jobs.length);
  report();
  const work = runJobs(jobs, {
    atOnce: options.aiCallsAtOnce,
    shouldStop: () => tools.signal?.aborted === true || failures.some(stopsEverything),
    onDone(job) {
      if (isOver) return;
      unfinished.delete(job);
      report();
    },
  });
  await Promise.race([work, waitForAbort(tools.signal)]);
  isOver = true;
  if (tools.signal?.aborted) {
    for (const { purpose } of unfinished) failures.push({ purpose, reason: 'out_of_time' });
  }
  if (failures.some(({ reason }) => reason === 'limit_reached')) {
    tools.logger.warn('Reached the AI spending limit for today, so some messages were not looked at');
  }

  // A message can be looked at twice: on its own and in its conversation. If either look finds it
  // unsafe, both are, because a link to one leads to the other.
  const unsafeIds = new Set([
    ...[...checks.values()].filter(({ safeToShow }) => !safeToShow).map(({ messageId }) => messageId),
    ...conversations.filter(({ safeToShow }) => !safeToShow).flatMap(({ messages }) => messages.map(({ id }) => id)),
  ]);
  const isUnsafe = ({ id }: ChatMessage) => unsafeIds.has(id);

  const addMessages = (messages: ChatMessage[]) =>
    messages.flatMap((message): AnalyzedMessage[] => {
      const check = checks.get(message.id);
      if (!check) return [];
      const { summary, answered, wantsResponse } = check;
      return [{ message, summary, answered, wantsResponse, safeToShow: !isUnsafe(message) }];
    });
  return {
    conversations: conversations
      .map((conversation) =>
        conversation.messages.some(isUnsafe) ? { ...conversation, safeToShow: false, link: undefined } : conversation,
      )
      .sort((a, b) => b.points.total - a.points.total),
    newcomers: addMessages(newcomers),
    questions: addMessages(questions),
    unsafeIds,
    failures,
  };
}

/** Whether every other call would fail for the same reason */
export function stopsEverything({ reason }: AnalysisFailure): boolean {
  return reason === 'limit_reached' || reason === 'unavailable';
}

interface Job {
  purpose: AiPurpose;
  run(): Promise<void>;
}

/** Runs jobs a few at a time. Once `shouldStop` returns true, no more of them start. */
async function runJobs(
  jobs: Job[],
  options: { atOnce: number; shouldStop: () => boolean; onDone: (job: Job) => void },
) {
  const waiting = [...jobs];
  const work = async () => {
    for (let job = waiting.shift(); job && !options.shouldStop(); job = waiting.shift()) {
      await job.run();
      options.onDone(job);
    }
  };
  await Promise.all(Array.from({ length: options.atOnce }, work));
}

/** Never finishes without a signal. */
function waitForAbort(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) resolve();
    else signal?.addEventListener('abort', () => resolve(), { once: true });
  });
}

interface Failed {
  failure: AnalysisFailure['reason'];
}

async function checkAnswers(
  { messages, checkIds, incompleteIds }: CheckBatch,
  tools: AiTools,
  options: AnalyzeOptions,
): Promise<AnswerCheck[] | Failed> {
  const batch = { messages, checkIds, findConversations: false, knownConversations: [] };
  const outcome = await analyzeBatch(batch, 'answer_check', new Labels(), tools, options);
  if (!outcome.ok) return { failure: outcome.reason };
  return outcome.result.answerChecks.map((check) =>
    incompleteIds.includes(check.messageId) ? { ...check, answered: true } : check,
  );
}

/**
 * Looks at one candidate, which may turn out to be several conversations. A long one takes several
 * calls, one after another. If any of them fails, the whole candidate is left out, because the
 * missing part could be where it stopped being safe to show.
 */
async function analyzeConversation(
  candidate: RankedConversation,
  authors: ReadonlyMap<string, string>,
  tools: AiTools,
  options: AnalyzeOptions,
): Promise<AnalyzedConversation[] | Failed> {
  const labels = new Labels();
  const found: FoundConversation[] = [];
  const messagesOf = ({ messageIds }: FoundConversation) => {
    const ids = new Set(messageIds);
    return candidate.messages.filter(({ id }) => ids.has(id));
  };
  for (const messages of splitIntoBatches(candidate.messages, options)) {
    if (tools.signal?.aborted) return { failure: 'out_of_time' };
    const knownConversations = found.map((conversation, index) => ({
      id: `${index}`,
      summary: conversation.summary,
      lastMessages: messagesOf(conversation).slice(-options.aiLastMessages),
    }));
    const batch = { messages, checkIds: [], findConversations: true, knownConversations };
    const outcome = await analyzeBatch(batch, 'conversation', labels, tools, options);
    if (!outcome.ok) return { failure: outcome.reason };
    for (const conversation of outcome.result.conversations) {
      const known = conversation.existingId === null ? undefined : found[Number(conversation.existingId)];
      if (known) Object.assign(known, continueConversation(known, conversation));
      else found.push(conversation);
    }
  }

  return found.flatMap((conversation): AnalyzedConversation[] => {
    const { summary, opening, safeToShow } = conversation;
    const messages = messagesOf(conversation);
    // Unsafe ones stay in the list, so it's known that they are.
    if (safeToShow && (summary === null || !hasSubstance(messages, options))) return [];
    return [
      {
        channelId: candidate.channelId,
        messages,
        summary,
        opening,
        safeToShow,
        link: chooseLink({ messages, opening, safeToShow }, options),
        points: countPoints(messages, { ...options, authorOf: (id) => authors.get(id) }),
      },
    ];
  });
}

/** One unsafe part makes all of it unsafe. An earlier opening no longer counts, as the chat has moved on. */
function continueConversation(earlier: FoundConversation, later: FoundConversation): FoundConversation {
  return {
    existingId: null,
    summary: later.summary ?? earlier.summary,
    messageIds: [...earlier.messageIds, ...later.messageIds],
    opening: later.opening,
    safeToShow: earlier.safeToShow && later.safeToShow,
  };
}
