import { z } from 'zod';
import { openingTypes, type Opening } from '../core/link.js';
import type { AiPrompt } from './prompt.js';

export interface FoundConversation {
  /** Set when it continues a known conversation */
  existingId: string | null;
  /** Null when the AI's summary broke the rules twice */
  summary: string | null;
  /** In the order of the batch. Empty only for a known conversation that became unsafe */
  messageIds: string[];
  opening: Opening | null;
  safeToShow: boolean;
}

export interface AnswerCheck {
  messageId: string;
  summary: string | null;
  answered: boolean;
  wantsResponse: boolean;
  safeToShow: boolean;
}

export interface BatchResult {
  conversations: FoundConversation[];
  /** One for each message that was to be checked */
  answerChecks: AnswerCheck[];
}

export type CheckedReply =
  | {
      ok: true;
      result: BatchResult;
      /** Worth another try, because something that could be shown has no usable summary */
      summaryMissing: boolean;
    }
  /** Says where the reply is wrong, and never quotes it */
  | { ok: false; problem: string };

/** Sent to the AI service, which holds the reply to it. Yes-or-no fields come after the summary. */
export const replyFormat = z.object({
  conversations: z.array(
    z.object({
      existing_id: z.string().nullable(),
      message_ids: z.array(z.string()),
      summary: z.string(),
      opening: z.object({ message_id: z.string().nullable(), type: z.enum(openingTypes) }),
      safe_to_show: z.boolean(),
    }),
  ),
  answered_checks: z.array(
    z.object({
      message_id: z.string(),
      summary: z.string(),
      answered: z.boolean(),
      wants_response: z.boolean(),
      safe_to_show: z.boolean(),
    }),
  ),
});

/** The service doesn't promise to keep the capitals of a fixed list of values. */
const lowercaseType = z.preprocess(
  (value) => (typeof value === 'string' ? value.toLowerCase() : value),
  z.enum(openingTypes),
);
const conversationFormat = replyFormat.shape.conversations.element;
const replySchema = replyFormat.extend({
  conversations: z.array(
    conversationFormat.extend({ opening: conversationFormat.shape.opening.extend({ type: lowercaseType }) }),
  ),
});

export interface SummaryLimits {
  summaryMaxLength: number;
  summaryQuotedWords: number;
}

/** Checks a reply against what was sent. Drops message and conversation IDs that weren't in it. */
export function checkReply(
  text: string,
  prompt: Pick<AiPrompt, 'messageIds' | 'conversationIds'>,
  sent: { messages: readonly { id: string; text: string }[]; findConversations: boolean; checkIds: readonly string[] },
  limits: SummaryLimits,
): CheckedReply {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // The error would quote the reply.
    return { ok: false, problem: 'not JSON' };
  }
  const parsed = replySchema.safeParse(json);
  if (!parsed.success) {
    const problems = parsed.error.issues.slice(0, 5).map(({ path, code }) => `${path.join('.')} (${code})`);
    return { ok: false, problem: `wrong shape: ${problems.join(', ')}` };
  }

  const sentWords = sent.messages.map((message) => ` ${splitWords(message.text).join(' ')} `);
  const checkSummary = (summary: string) => cleanSummary(summary, sentWords, limits);
  const order = new Map(sent.messages.map(({ id }, index) => [id, index]));
  const used = new Set<string>();
  const replied = sent.findConversations ? parsed.data.conversations : [];
  const unsafe = replied.filter(({ safe_to_show }) => !safe_to_show);
  // It can't be told what these are about, so nothing else in the reply can be trusted to be safe.
  if (unsafe.some((found) => !isPlaced(found, prompt))) return { ok: false, problem: 'unsafe, but not clear what' };
  const unsafeIds = new Set(unsafe.flatMap(({ message_ids }) => message_ids));
  const conversations = replied.flatMap((found): FoundConversation[] => {
    const safeToShow = found.safe_to_show && !found.message_ids.some((id) => unsafeIds.has(id));
    const messageIds = found.message_ids.flatMap((shortId) => {
      const id = prompt.messageIds.get(shortId);
      if (id === undefined || used.has(id)) return [];
      used.add(id);
      return [id];
    });
    const existingId = (found.existing_id !== null && prompt.conversationIds.get(found.existing_id)) || null;
    // Without messages of its own, all that's worth keeping is that a known conversation is unsafe.
    if (messageIds.length === 0 && (existingId === null || safeToShow)) return [];
    const { message_id: openingId, type } = found.opening;
    const messageId = openingId === null ? undefined : prompt.messageIds.get(openingId);
    return [
      {
        existingId,
        summary: checkSummary(found.summary),
        messageIds: messageIds.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
        opening: messageId !== undefined && messageIds.includes(messageId) && type !== 'none' ? { messageId, type } : null,
        safeToShow,
      },
    ];
  });

  const answerChecks = sent.checkIds.map((messageId): AnswerCheck => {
    const checks = parsed.data.answered_checks.filter(({ message_id }) => prompt.messageIds.get(message_id) === messageId);
    // Without a clear verdict, never say that someone was ignored.
    return {
      messageId,
      summary: checks[0] ? checkSummary(checks[0].summary) : null,
      answered: checks.length === 0 || checks.some(({ answered }) => answered),
      wantsResponse: checks.length > 0 && checks.every(({ wants_response }) => wants_response),
      safeToShow: checks.length > 0 && checks.every(({ safe_to_show }) => safe_to_show),
    };
  });

  const summaryMissing =
    conversations.some(({ summary, safeToShow }) => summary === null && safeToShow) ||
    answerChecks.some((check) => check.summary === null && check.safeToShow && !check.answered && check.wantsResponse);
  return { ok: true, result: { conversations, answerChecks }, summaryMissing };
}

/** Whether it's clear which messages or known conversation this is about */
function isPlaced(
  found: { existing_id: string | null; message_ids: string[] },
  { messageIds, conversationIds }: Pick<AiPrompt, 'messageIds' | 'conversationIds'>,
): boolean {
  if (found.existing_id !== null && conversationIds.has(found.existing_id)) return true;
  // With a made-up ID, it may have meant any of the known ones.
  if (found.existing_id !== null && conversationIds.size > 0) return false;
  return found.message_ids.some((id) => messageIds.has(id));
}

/**
 * Merges two replies about the same batch. The second has better summaries, but it can't take back
 * that something is unsafe or was answered.
 */
export function combineCarefully(first: BatchResult, second: BatchResult): BatchResult {
  const unsafe = first.conversations.filter(({ safeToShow }) => !safeToShow);
  const unsafeIds = new Set(unsafe.flatMap(({ messageIds }) => messageIds));
  const unsafeKnown = new Set(unsafe.flatMap(({ existingId }) => existingId ?? []));
  const conversations = second.conversations.map((conversation) => {
    const { existingId, messageIds, safeToShow } = conversation;
    const wasUnsafe = messageIds.some((id) => unsafeIds.has(id)) || (existingId !== null && unsafeKnown.has(existingId));
    return { ...conversation, safeToShow: safeToShow && !wasUnsafe };
  });
  const continued = new Set(conversations.map(({ existingId }) => existingId));
  return {
    conversations: [
      ...conversations,
      ...unsafe
        .filter(({ existingId }) => existingId !== null && !continued.has(existingId))
        .map((conversation) => ({ ...conversation, messageIds: [], opening: null })),
    ],
    answerChecks: second.answerChecks.map((check) => {
      const earlier = first.answerChecks.find(({ messageId }) => messageId === check.messageId);
      if (!earlier) return check;
      return {
        ...check,
        summary: check.summary ?? earlier.summary,
        answered: check.answered || earlier.answered,
        wantsResponse: check.wantsResponse && earlier.wantsResponse,
        safeToShow: check.safeToShow && earlier.safeToShow,
      };
    }),
  };
}

/** "User 1", also in the languages a summary may be written in */
const LABEL =
  /(?:users?|usuari[oa]s?|usuário|utilisat(?:eur|rice)|(?:be)?nutzer(?:in)?|utente|gebruiker|użytkownik|kullanıcı|пользователь|ユーザー|用户|用戶|사용자)[\s_#-]*\d/iu;
/** A summary with at least this many words must not be the same as a whole message */
const WORDS_IN_QUOTE = 4;
const LINK_OR_MENTION = /[@<>\n`]|https?:|www\.|\w\.[a-z]{2,}\//i;

const segmenter = new Intl.Segmenter('en', { granularity: 'word' });

/** Returns null for a summary that is empty or too long, or that holds a label, link, mention or quote. */
function cleanSummary(summary: string, sentWords: readonly string[], limits: SummaryLimits): string | null {
  const text = summary.trim();
  if (text === '' || text.length > limits.summaryMaxLength) return null;
  if (LABEL.test(text.normalize('NFKC')) || LINK_OR_MENTION.test(text)) return null;

  const words = splitWords(text);
  // Shorter messages, such as a game's name, can be the topic itself.
  if (words.length >= WORDS_IN_QUOTE && sentWords.includes(` ${words.join(' ')} `)) return null;
  for (let start = 0; start + limits.summaryQuotedWords <= words.length; start++) {
    const run = ` ${words.slice(start, start + limits.summaryQuotedWords).join(' ')} `;
    if (sentWords.some((message) => message.includes(run))) return null;
  }
  return text;
}

function splitWords(text: string): string[] {
  // Phones type another apostrophe than keyboards do.
  const plain = text.normalize('NFKC').replaceAll('’', "'").toLowerCase();
  return [...segmenter.segment(plain)].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment);
}
