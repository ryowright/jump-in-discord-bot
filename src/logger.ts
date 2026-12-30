import { pino, type DestinationStream, type Logger } from 'pino';

/**
 * Keeps only known-safe fields. Discord errors also carry the request body and URL,
 * which can hold message text and interaction tokens, and those must never be logged.
 * Prisma puts the data being saved in its messages, and JSON errors quote the text they couldn't
 * read, which can be part of a Discord message. For those, only the code and stack are kept.
 */
function serializeError(error: unknown) {
  if (!(error instanceof Error)) return { message: 'A non-error value was thrown' };
  const { code, status } = error as { code?: unknown; status?: unknown };
  const isPrisma = error.name.startsWith('PrismaClient');
  if (isPrisma || error instanceof SyntaxError) {
    const stack = error.stack?.split('\n').filter((line) => /^\s+at /.test(line)).join('\n');
    return { type: error.name, message: `${isPrisma ? 'Database' : 'Syntax'} error (details hidden)`, stack, code };
  }
  return { type: error.name, message: error.message, stack: error.stack, code, status };
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = {
    level,
    redact: ['token', '*.token', 'DISCORD_TOKEN', '*.DISCORD_TOKEN'],
    serializers: { err: serializeError },
  };
  return destination ? pino(options, destination) : pino(options);
}
