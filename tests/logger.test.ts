import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';

function capture() {
  const lines: string[] = [];
  const logger = createLogger('info', { write: (line) => void lines.push(line) });
  return { logger, output: () => lines.join('') };
}

describe('createLogger', () => {
  it('hides tokens', () => {
    const { logger, output } = capture();
    logger.info({ token: 'secret', env: { DISCORD_TOKEN: 'secret' } }, 'hello');
    expect(output()).toContain('hello');
    expect(output()).not.toContain('secret');
  });

  it('logs what went wrong without the request body or URL', () => {
    const { logger, output } = capture();
    const error = Object.assign(new Error('Missing Permissions'), {
      code: 50013,
      status: 403,
      url: 'https://discord.com/api/interactions/1/secret/callback',
      requestBody: { json: { content: 'secret message text' } },
    });
    logger.error({ err: error }, 'Command failed');
    expect(output()).toContain('Missing Permissions');
    expect(output()).toContain('50013');
    expect(output()).not.toContain('secret');
  });
});
