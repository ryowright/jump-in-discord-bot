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
  /** How far back to read messages for the preview */
  historyLookbackMs: 7 * DAY_MS,
  /** The most messages read from one channel, newest first, including bots' messages */
  historyMessagesPerChannel: 2_000,
  /** How long to wait for Discord to say whether the app gets message text */
  messageContentCheckTimeoutMs: 10_000,
  /** Channels still being read after this keep what they have so far */
  historyTimeoutMs: 60_000,
  /** Join dates not found by then count as unknown */
  joinDateTimeoutMs: 30_000,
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
} as const;
