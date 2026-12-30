import { AnthropicError } from '@anthropic-ai/sdk';
import { pino, type DestinationStream, type Logger } from 'pino';

/**
 * Keeps only known-safe fields. Discord errors also carry the request body and URL,
 * which can hold message text and interaction tokens, and those must never be logged.
 * Prisma puts the data being saved in its messages, and JSON errors quote the text they couldn't
 * read, which can be part of a Discord message. The AI service's errors can repeat what was sent to
 * it. For those, only the code and stack are kept.
 */
function serializeError(error: unknown) {
  if (!(error instanceof Error)) return { message: 'A non-error value was thrown' };
  const { code, status } = error as { code?: unknown; status?: unknown };
  const hidden = error.name.startsWith('PrismaClient')
    ? 'Database'
    : error instanceof AnthropicError
      ? 'AI service'
      : error instanceof SyntaxError
        ? 'Syntax'
        : undefined;
  if (hidden) {
    const stack = error.stack?.split('\n').filter((line) => /^\s+at /.test(line)).join('\n');
    return { type: error.name, message: `${hidden} error (details hidden)`, stack, code, status };
  }
  return { type: error.name, message: error.message, stack: error.stack, code, status };
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = {
    level,
    redact: ['token', '*.token', 'DISCORD_TOKEN', '*.DISCORD_TOKEN', 'ANTHROPIC_API_KEY', '*.ANTHROPIC_API_KEY'],
    serializers: { err: serializeError },
  };
  return destination ? pino(options, destination) : pino(options);
}
