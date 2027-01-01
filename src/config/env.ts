import { z } from 'zod';

/** What a script needs when it only talks to Discord. */
export const discordEnvSchema = z.object({
  DISCORD_TOKEN: z.string(),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

/** What a script needs when it only talks to the AI. */
export const aiEnvSchema = z.object({
  ANTHROPIC_API_KEY: z.string(),
});

/** What the bot needs. */
export const botEnvSchema = discordEnvSchema.extend({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must start with postgresql://' }),
  /** Without it the bot stays online but can't make previews. */
  ANTHROPIC_API_KEY: z.string().optional(),
});

export class EnvError extends Error {
  override name = 'EnvError';
}

/** Checks the environment variables. Error messages name the variables but never show their values. */
export function parseEnv<Schema extends z.ZodObject>(
  schema: Schema,
  source: Record<string, string | undefined>,
): z.infer<Schema> {
  // A blank line such as "DISCORD_TOKEN=" counts as missing.
  const filled = Object.fromEntries(
    Object.entries(source)
      .map(([name, value]) => [name, value?.trim()] as const)
      .filter(([, value]) => value),
  );

  const result = schema.safeParse(filled);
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
export function loadEnvOrExit<Schema extends z.ZodObject>(schema: Schema): z.infer<Schema> {
  try {
    return parseEnv(schema, process.env);
  } catch (error) {
    if (!(error instanceof EnvError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
