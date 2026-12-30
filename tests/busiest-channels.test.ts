import { describe, expect, it } from 'vitest';
import { pickBusiest } from '../src/core/busiest-channels.js';

const HOUR = 60 * 60 * 1000;
const now = 1_000 * HOUR;
const options = { now, lookbackMs: 168 * HOUR, limit: 2 };

/** Messages spread evenly over the last hours */
const messages = (count: number, hours: number) =>
  Array.from({ length: count }, (_, index) => now - (index / count) * hours * HOUR);

describe('pickBusiest', () => {
  it('puts the busiest channels first and stops at the limit', () => {
    const channels = [
      { channelId: 'quiet', humanMessageTimes: messages(5, 100) },
      { channelId: 'busiest', humanMessageTimes: messages(50, 100) },
      { channelId: 'busy', humanMessageTimes: messages(20, 100) },
    ];
    expect(pickBusiest(channels, options)).toEqual(['busiest', 'busy']);
  });

  it('knows that 100 messages today beat 100 messages this week', () => {
    const channels = [
      { channelId: 'week', humanMessageTimes: messages(100, 160), readBackTo: now - 160 * HOUR },
      { channelId: 'today', humanMessageTimes: messages(100, 20), readBackTo: now - 20 * HOUR },
    ];
    expect(pickBusiest(channels, options)).toEqual(['today', 'week']);
  });

  it('is not fooled by bots filling up the messages it read', () => {
    const channels = [
      { channelId: 'bots', humanMessageTimes: messages(2, 20), readBackTo: now - 20 * HOUR },
      { channelId: 'people', humanMessageTimes: messages(90, 160) },
    ];
    expect(pickBusiest(channels, options)).toEqual(['people', 'bots']);
  });

  it('leaves out channels where nobody wrote recently', () => {
    const channels = [
      { channelId: 'empty', humanMessageTimes: [] },
      { channelId: 'old', humanMessageTimes: [now - 200 * HOUR] },
    ];
    expect(pickBusiest(channels, options)).toEqual([]);
  });
});
