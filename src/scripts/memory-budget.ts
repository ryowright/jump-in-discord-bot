import type { AiBudget } from '../ai/budget.js';
import type { Usage } from '../ai/claude.js';

/**
 * Works like the daily limit of a server, but without a database.
 *
 * @param spent Filled with what each call cost
 */
export function createMemoryBudget(spent: Usage[], mostUsd: number): AiBudget {
  return {
    reserve(_purpose, most) {
      const total = spent.reduce((sum, { costUsd }) => sum + costUsd, 0);
      if (total + most.costUsd > mostUsd) return Promise.resolve(undefined);
      const index = spent.push(most) - 1;
      return Promise.resolve({
        settle(actual) {
          spent[index] = actual;
          return Promise.resolve();
        },
      });
    },
  };
}
