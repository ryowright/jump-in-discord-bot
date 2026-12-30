import { z } from 'zod';

const envSchema = z.object({
  DISCORD_TOKEN: z.string(),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  override name = 'EnvError';
}

/** Checks the environment variables. Error messages name the variables but never show their values. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  // A blank line such as "DISCORD_TOKEN=" counts as missing.
  const filled = Object.fromEntries(
    Object.entries(source)
      .map(([name, value]) => [name, value?.trim()] as const)
      .filter(([, value]) => value),
  );

  const result = envSchema.safeParse(filled);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join('.');
    return name in filled ? `${name} is not valid: ${issue.message}` : `${name} is missing`;
  });
  throw new EnvError(
    `Check your environment variables (see .env.example):\n- ${problems.join('\n- ')}`,
  );
}

/** Reads process.env, or prints what is wrong and stops the process. */
export function loadEnvOrExit(): Env {
  try {
    return parseEnv(process.env);
  } catch (error) {
    if (!(error instanceof EnvError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
