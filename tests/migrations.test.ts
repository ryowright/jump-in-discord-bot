import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, inject, it } from 'vitest';

it('has a migration for every schema change', { timeout: 60_000 }, async () => {
  const args = ['prisma', 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma'];
  const { stdout } = await promisify(execFile)('npx', args, {
    env: { ...process.env, DATABASE_URL: inject('databaseUrl') },
  });
  expect(stdout, 'Run npm run db:migrate').toContain('No difference detected');
});
