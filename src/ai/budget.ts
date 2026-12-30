import type { Usage } from './claude.js';

/** What a call is for, saved with its cost */
export type AiPurpose = 'conversation' | 'answer_check';

/**
 * Keeps AI spending under a limit. Each call sets aside the most it can cost before it starts, so
 * calls running at the same time can't go over the limit together.
 */
export interface AiBudget {
  /** Returns nothing when the call might go over the limit. Throws if it can't tell. */
  reserve(purpose: AiPurpose, most: Usage): Promise<Reservation | undefined>;
}

export interface Reservation {
  /** Replaces the reserved amount with the real one. Without this, the reserved amount stays. */
  settle(actual: Usage): Promise<void>;
}
