const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Starting guesses to tune in test servers. */
export const settings = {
  /** Channels /setup selects for the owner the first time */
  suggestedChannels: 5,
  /** Channels /setup looks at to find the busiest, most recently active first */
  channelsCheckedForSuggestions: 20,
  /** Channels with no messages in this time are never suggested */
  suggestionLookbackMs: 7 * DAY_MS,
  /** After this, /setup suggests from the channels it has checked so far */
  suggestionTimeoutMs: 5_000,
  /** How far back to read messages */
  historyLookbackMs: 7 * DAY_MS,
  /** The most messages read from one channel, newest first, including bots' messages */
  historyMessagesPerChannel: 2_000,
  /** How long to wait for Discord to say whether the app gets message text */
  messageContentCheckTimeoutMs: 10_000,
  /** Channels still being read after this keep what they have so far */
  historyTimeoutMs: 45_000,
  /** Join dates not found by then count as unknown */
  joinDateTimeoutMs: 20_000,
  /** A pause this long starts a new conversation */
  conversationGapMs: 10 * MINUTE_MS,
  /** A reply can bring back a conversation that went quiet less than this long ago */
  conversationRevivalMs: 3 * DAY_MS,
  /** Only this many messages per person earn a conversation points, starting with their first */
  scoredMessagesPerPerson: 5,
  /** A message with this many words has some substance */
  substanceWords: 4,
  /** A conversation needs this many people who each wrote a message with substance */
  peopleWithSubstance: 2,
  /** Someone is a newcomer for this long after joining */
  newcomerMs: 7 * DAY_MS,
  /** A newcomer's message isn't ignored until it has waited this long */
  newcomerWaitMs: 10 * MINUTE_MS,
  /** A question isn't unanswered until it has waited this long */
  questionWaitMs: 2 * HOUR_MS,
  /** Shorter questions, such as "why?", are part of a back-and-forth */
  questionWords: 2,
  /** The most messages from one person in each list of messages that may need an answer */
  unansweredPerPerson: 3,
  /** The AI looks at this many conversations, starting with the most points */
  aiConversations: 10,
  /** The AI looks at this many messages from each list of messages that may need an answer */
  aiChecksPerList: 20,
  /** The most one server's AI calls may cost per day. Resets at midnight UTC */
  aiDailyLimitUsd: 0.25,
  /** The most messages in one AI call */
  aiBatchMessages: 100,
  /** The most text in one AI call. Prompts over 100,000 tokens cost five times more per token */
  aiBatchBytes: 50_000,
  /** The AI reads only the newest part of a conversation that needs more calls than this */
  aiBatchesPerConversation: 5,
  /** When a conversation goes on in another call, this many of its messages are sent again for context */
  aiLastMessages: 4,
  /** The most messages checked for an answer in one AI call */
  aiChecksPerBatch: 10,
  /** Messages sent from before one that is checked for an answer */
  checkMessagesBefore: 5,
  /** Messages sent from after one that is checked for an answer */
  checkMessagesAfter: 40,
  /** An answer can come up to this long after the message */
  checkAnswerMs: 3 * DAY_MS,
  /** AI calls running at the same time for one server */
  aiCallsAtOnce: 10,
  /** How long to wait for one AI reply */
  aiTimeoutMs: 60_000,
  /** How long to wait before trying a failed AI call again, unless the AI service says */
  aiRetryDelayMs: 2_000,
  /** Skip the call instead when the AI service asks for a longer wait than this */
  aiRetryDelayMaxMs: 30_000,
  /** The most the AI may write per call, including its thinking */
  aiMaxTokensOut: 8_000,
  /** Longer summaries are refused */
  summaryMaxLength: 120,
  /** A summary sharing this many words in a row with a message counts as a quote */
  summaryQuotedWords: 8,
  /** After this many later messages in the same conversation, an opening is too old to link to */
  openingExpiresAfter: 20,
  /** The preview shows what is ready after this. Discord allows 15 minutes in all */
  previewTimeoutMs: 140_000,
  /** How far back to read when the preview would be empty */
  previewFallbackLookbackMs: 30 * DAY_MS,
  /** Extra time for reading further back */
  previewFallbackTimeoutMs: 120_000,
  /** The most items in a preview */
  previewItems: 5,
  /** The most newcomers in a preview, unless there is room left */
  previewNewcomers: 2,
  /** The most questions in a preview, unless there is room left */
  previewQuestions: 2,
  /** How often the progress message may change */
  previewProgressMs: 3_000,
  /** How often a running preview saves that it's still running */
  previewHeartbeatMs: 10_000,
  /** A running preview that hasn't saved that for this long was cut off, such as by a restart */
  previewStaleMs: 30_000,
  /** How long to wait before trying to save a finished preview again */
  previewSaveRetryMs: 1_000,
  /** A preview can be made again after this, or when the channels change */
  previewFreshMs: DAY_MS,
  /** An older preview is never shown again */
  previewExpiresMs: 30 * DAY_MS,
  /** When a linked message was deleted, try this many others */
  linkFallbacks: 5,
  /** Give the link without checking its message when Discord takes longer than this */
  linkCheckTimeoutMs: 5_000,
} as const;
