import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createServerBudget } from '../src/db/ai-calls.js';
import { createDb } from '../src/db/client.js';
import { addServer, deleteServers } from '../src/db/servers.js';
import { createLogger } from '../src/logger.js';

const db = createDb(inject('databaseUrl'), createLogger('silent'));
const limit = { aiDailyLimitUsd: 0.25 };
const cost = (costUsd: number) => ({ tokensIn: 1_000, tokensOut: 100, costUsd });

beforeEach(async () => {
  await db.server.deleteMany();
  await addServer(db, '1');
  await addServer(db, '2');
});
afterAll(() => db.$disconnect());

describe('the daily AI limit', () => {
  it('saves each call before it starts, then what it really cost', async () => {
    const budget = createServerBudget(db, '1', limit);
    const call = await budget.reserve('conversation', cost(0.01));
    expect(await db.aiCall.findMany()).toMatchObject([{ serverId: '1', purpose: 'conversation', tokensIn: 1_000 }]);
    await call?.settle({ tokensIn: 700, tokensOut: 50, costUsd: 0.000095 });
    const [saved] = await db.aiCall.findMany();
    expect(saved).toMatchObject({ tokensIn: 700, tokensOut: 50 });
    expect(saved?.costUsd.toNumber()).toBe(0.000095);
  });

  it('holds when many calls start at the same time, even from two copies of the bot', async () => {
    const copies = [createDb(inject('databaseUrl'), createLogger('silent')), db];
    const calls = await Promise.all(
      copies.flatMap((copy) =>
        Array.from({ length: 5 }, () => createServerBudget(copy, '1', limit).reserve('conversation', cost(0.1))),
      ),
    );
    await copies[0]?.$disconnect();
    expect(calls.filter((call) => call !== undefined)).toHaveLength(2);
    expect(await db.aiCall.count()).toBe(2);
  });

  it('counts what calls really cost, for each server alone', async () => {
    const budget = createServerBudget(db, '1', limit);
    const call = await budget.reserve('conversation', cost(0.2));
    expect(await budget.reserve('conversation', cost(0.1))).toBeUndefined();
    expect(await createServerBudget(db, '2', limit).reserve('conversation', cost(0.1))).toBeDefined();
    await call?.settle(cost(0.001));
    expect(await budget.reserve('conversation', cost(0.1))).toBeDefined();
  });

  it('starts again at midnight UTC', async () => {
    let now = new Date('2026-01-15T23:59:59.999Z');
    const budget = createServerBudget(db, '1', limit, () => now);
    expect(await budget.reserve('conversation', cost(0.2))).toBeDefined();
    expect(await budget.reserve('conversation', cost(0.2))).toBeUndefined();
    now = new Date('2026-01-16T00:00:00.000Z');
    expect(await budget.reserve('conversation', cost(0.2))).toBeDefined();
    expect(await budget.reserve('conversation', cost(0.2))).toBeUndefined();
  });

  it('refuses calls for a server that is gone, and does not bring it back', async () => {
    const budget = createServerBudget(db, '1', limit);
    const call = await budget.reserve('conversation', cost(0.01));
    await deleteServers(db, ['1']);
    await call?.settle(cost(0.001));
    await expect(budget.reserve('conversation', cost(0.01))).rejects.toThrow('not saved');
    expect(await db.aiCall.count()).toBe(0);
  });
});
