import type { ChatMessage } from './chat-message.js';

export interface BatchLimits {
  aiBatchMessages: number;
  aiBatchBytes: number;
}

export interface CheckBatch {
  channelId: string;
  /** Oldest first, with the messages around each one to check */
  messages: ChatMessage[];
  /** The messages to check for an answer */
  checkIds: string[];
  /** Those of `checkIds` whose answer may be in a message that was too long to include */
  incompleteIds: string[];
}

/**
 * Splits one conversation, oldest message first, into parts small enough for one AI call each.
 * When there would be too many parts, it leaves out the oldest messages.
 */
export function splitIntoBatches(
  messages: readonly ChatMessage[],
  limits: BatchLimits & { aiBatchesPerConversation: number },
): ChatMessage[][] {
  const { aiBatchMessages, aiBatchBytes, aiBatchesPerConversation } = limits;
  const kept = messages.slice(-aiBatchMessages * aiBatchesPerConversation);
  // Even parts, so that 101 messages don't become 100 and a single one that makes no sense alone.
  const size = Math.ceil(kept.length / Math.ceil(kept.length / aiBatchMessages));

  const batches: ChatMessage[][] = [];
  let bytes = 0;
  for (const message of kept.toReversed()) {
    const batch = batches.at(-1);
    const added = countBytes(message);
    if (batch && batch.length < size && bytes + added <= aiBatchBytes) {
      batch.push(message);
      bytes += added;
    } else {
      if (batches.length === aiBatchesPerConversation) break;
      batches.push([message]);
      bytes = added;
    }
  }
  return batches.map((batch) => batch.reverse()).reverse();
}

/**
 * Groups messages that may need an answer with what was said around them, including after the
 * conversation ended, because someone may have answered after a long pause. Messages in the same
 * part of a channel share a call.
 *
 * @param channels Every message read from each channel, oldest first
 */
export function groupChecks(
  checks: readonly ChatMessage[],
  channels: ReadonlyMap<string, readonly ChatMessage[]>,
  options: BatchLimits & {
    aiChecksPerBatch: number;
    checkMessagesBefore: number;
    checkMessagesAfter: number;
    checkAnswerMs: number;
  },
): CheckBatch[] {
  const batches: CheckBatch[] = [];
  for (const [channelId, messages] of channels) {
    const wanted = new Set(checks.filter((check) => check.channelId === channelId).map(({ id }) => id));
    let batch: { checkIds: string[]; incompleteIds: string[]; indexes: Set<number>; bytes: number } | undefined;
    const finish = () => {
      if (!batch) return;
      const indexes = [...batch.indexes].sort((a, b) => a - b);
      const { checkIds, incompleteIds } = batch;
      batches.push({ channelId, checkIds, incompleteIds, messages: indexes.flatMap((index) => messages[index] ?? []) });
    };

    for (const [index, { id }] of messages.entries()) {
      if (!wanted.has(id)) continue;
      const { picked: around, isComplete } = pickAround(messages, index, options);
      const added = around.filter((other) => !batch?.indexes.has(other));
      const bytes = countBytesAt(messages, added);
      const fits =
        batch !== undefined &&
        batch.checkIds.length < options.aiChecksPerBatch &&
        batch.indexes.size + added.length <= options.aiBatchMessages &&
        batch.bytes + bytes <= options.aiBatchBytes;
      if (batch && fits) {
        batch.checkIds.push(id);
        added.forEach((other) => batch?.indexes.add(other));
        batch.bytes += bytes;
      } else {
        finish();
        batch = { checkIds: [id], incompleteIds: [], indexes: new Set(around), bytes: countBytesAt(messages, around) };
      }
      if (!isComplete) batch.incompleteIds.push(id);
    }
    finish();
  }
  return batches;
}

/** Picks later messages before earlier ones, and skips those too long to fit. */
function pickAround(
  messages: readonly ChatMessage[],
  index: number,
  options: BatchLimits & { checkMessagesBefore: number; checkMessagesAfter: number; checkAnswerMs: number },
): { picked: number[]; /** False when later messages were skipped */ isComplete: boolean } {
  const checked = messages[index];
  if (!checked) return { picked: [], isComplete: true };
  const after = Array.from({ length: options.checkMessagesAfter }, (_, i) => index + 1 + i).filter((i) => {
    const message = messages[i];
    return message !== undefined && message.sentAt - checked.sentAt <= options.checkAnswerMs;
  });
  const before = Array.from({ length: options.checkMessagesBefore }, (_, i) => index - 1 - i).filter((i) => i >= 0);

  const picked = [index];
  let bytes = countBytes(checked);
  let isComplete = true;
  for (const other of [...after, ...before].slice(0, options.aiBatchMessages - 1)) {
    const added = countBytesAt(messages, [other]);
    if (bytes + added > options.aiBatchBytes) {
      if (other > index) isComplete = false;
      continue;
    }
    picked.push(other);
    bytes += added;
  }
  return { picked, isComplete };
}

function countBytesAt(messages: readonly ChatMessage[], indexes: readonly number[]) {
  return indexes.reduce((bytes, index) => bytes + countBytes(messages[index]), 0);
}

function countBytes(message: ChatMessage | undefined) {
  return message ? Buffer.byteLength(JSON.stringify(message.text)) : 0;
}
