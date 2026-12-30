const DAY_MS = 24 * 60 * 60 * 1000;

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
} as const;
