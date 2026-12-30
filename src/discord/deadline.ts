export interface Deadline {
  /** Runs a request, or returns undefined once time is up. */
  run<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T | undefined>;
}

/** Starts one time limit shared by many requests. */
export function startDeadline(ms: number): Deadline {
  const signal = AbortSignal.timeout(ms);
  return {
    async run(request) {
      if (signal.aborted) return undefined;
      const { promise: timeUp, resolve } = Promise.withResolvers<undefined>();
      const stop = () => resolve(undefined);
      signal.addEventListener('abort', stop);
      try {
        // The signal alone isn't enough: discord.js ignores it while waiting out a rate limit.
        return await Promise.race([request(signal), timeUp]);
      } catch (error) {
        if (signal.aborted) return undefined;
        throw error;
      } finally {
        // Otherwise every answer, with its message text, stays in memory until time is up.
        signal.removeEventListener('abort', stop);
      }
    },
  };
}
