import { APIError } from '@anthropic-ai/sdk';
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

  it('hides the saved data that Prisma puts in its messages', () => {
    const { logger, output } = capture();
    const error = Object.assign(new Error('Invalid value\n  summary: "secret"'), {
      name: 'PrismaClientValidationError',
      code: 'P2000',
    });
    logger.error({ err: error }, 'Could not save');
    expect(output()).toContain('PrismaClientValidationError');
    expect(output()).toContain('P2000');
    expect(output()).toContain('logger.test.ts');
    expect(output()).not.toContain('secret');
  });

  it('hides the text that JSON errors quote', () => {
    const { logger, output } = capture();
    try {
      JSON.parse('{"content": secret message text');
    } catch (error) {
      expect(String(error)).toContain('secret');
      logger.error({ err: error }, 'Could not read');
    }
    expect(output()).toContain('SyntaxError');
    expect(output()).toContain('logger.test.ts');
    expect(output()).not.toContain('secret');
  });

  it("hides the AI service's messages, which can repeat what was sent", () => {
    const { logger, output } = capture();
    const body = { type: 'error', error: { type: 'invalid_request_error', message: 'secret message text' } };
    const error = APIError.generate(400, body, undefined, new Headers());
    expect(String(error)).toContain('secret');
    logger.error({ err: error, env: { ANTHROPIC_API_KEY: 'secret' } }, 'AI call failed');
    expect(output()).toContain('AI service error');
    expect(output()).toContain('400');
    expect(output()).toContain('logger.test.ts');
    expect(output()).not.toContain('secret');
  });
});
