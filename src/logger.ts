import { pino, type DestinationStream, type Logger } from 'pino';

/**
 * Keeps only known-safe fields. Discord errors also carry the request body and URL,
 * which can hold message text and interaction tokens, and those must never be logged.
 */
function serializeError(error: unknown) {
  if (!(error instanceof Error)) return { message: 'A non-error value was thrown' };
  const { code, status } = error as { code?: unknown; status?: unknown };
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
