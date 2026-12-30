import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/** Creates the test database if needed and applies every migration to it. */
export async function setup(project: TestProject) {
  const databaseUrl =
    process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5439/jumpin_test';
  // The tests delete everything, so they must never run against a real database.
  if (!new URL(databaseUrl).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must name a database that ends in _test');
  }

  try {
    await promisify(execFile)('npx', ['prisma', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      timeout: 60_000,
    });
  } catch (error) {
    const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
    throw new Error(
      `Could not prepare the test database. Is Postgres running? Start it with: npm run db:up\n${stdout}${stderr}`,
      { cause: error },
    );
  }
  project.provide('databaseUrl', databaseUrl);
}
