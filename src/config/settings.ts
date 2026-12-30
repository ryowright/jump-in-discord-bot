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
} as const;
