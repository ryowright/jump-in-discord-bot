import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { defineConfig } from 'prisma/config';

// Prisma doesn't read .env by itself. Variables that are already set win over the file.
if (existsSync('.env')) loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` works without a URL. Commands that connect need one.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
