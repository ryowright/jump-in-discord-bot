import { PrismaPg } from '@prisma/adapter-pg';
import type { Logger } from 'pino';
import { PrismaClient } from '../generated/prisma/client.js';

export type Db = PrismaClient;

export function createDb(url: string, logger: Logger): Db {
  const adapter = new PrismaPg(
    // Without both timeouts, a database that stops answering would hang the bot's queries forever.
    { connectionString: url, connectionTimeoutMillis: 10_000, query_timeout: 30_000, keepAlive: true },
    { onPoolError: (error) => logger.warn({ err: error }, 'Lost an idle database connection') },
  );
  return new PrismaClient({ adapter });
}
