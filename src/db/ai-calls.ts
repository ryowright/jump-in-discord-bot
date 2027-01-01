import type { AiBudget } from '../ai/budget.js';
import type { Db } from './client.js';

/**
 * Limits what one server's AI calls cost per day, starting at midnight UTC. Each call is a saved row
 * from before it starts, so the limit also holds across restarts and overlapping deploys.
 */
export function createServerBudget(
  db: Db,
  serverId: string,
  options: { aiDailyLimitUsd: number },
  now = () => new Date(),
): AiBudget {
  return {
    async reserve(purpose, most) {
      const id = await db.$transaction(async (tx) => {
        // Makes calls for the same server wait for each other here. Other tables can still link to the row.
        const servers = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Server" WHERE id = ${serverId} FOR NO KEY UPDATE`;
        if (servers.length === 0) throw new Error('The server is not saved, so its AI calls cannot be counted');

        const calledAt = now();
        const { _sum } = await tx.aiCall.aggregate({
          where: { serverId, calledAt: { gte: startOfDay(calledAt) } },
          _sum: { costUsd: true },
        });
        if ((_sum.costUsd?.toNumber() ?? 0) + most.costUsd > options.aiDailyLimitUsd) return undefined;
        const call = await tx.aiCall.create({ data: { serverId, purpose, calledAt, ...most }, select: { id: true } });
        return call.id;
      });
      if (id === undefined) return undefined;
      return {
        async settle(actual) {
          // Changes nothing if the server removed the bot in the meantime.
          await db.aiCall.updateMany({ where: { id }, data: actual });
        },
      };
    },
  };
}

function startOfDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** What a server's AI calls cost since a moment. Calls that are running count as the most they can cost. */
export async function sumAiCosts(db: Db, serverId: string, since: Date): Promise<{ calls: number; costUsd: number }> {
  const { _count, _sum } = await db.aiCall.aggregate({
    where: { serverId, calledAt: { gte: since } },
    _count: true,
    _sum: { costUsd: true },
  });
  return { calls: _count, costUsd: _sum.costUsd?.toNumber() ?? 0 };
}

/** When the daily limit that was reached at `date` starts over */
export function nextReset(date: Date): Date {
  return new Date(startOfDay(date).getTime() + 24 * 60 * 60 * 1000);
}
