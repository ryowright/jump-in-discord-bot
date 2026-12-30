import { describe, expect, it } from 'vitest';
import { EnvError, parseEnv } from '../src/config/env.js';

describe('parseEnv', () => {
  it('returns the checked variables and defaults the log level to info', () => {
    expect(parseEnv({ DISCORD_TOKEN: 'abc', UNRELATED: 'x' })).toEqual({
      DISCORD_TOKEN: 'abc',
      LOG_LEVEL: 'info',
    });
  });

  it.each([{}, { DISCORD_TOKEN: '' }, { DISCORD_TOKEN: '  ' }, { DISCORD_TOKEN: undefined }])(
    'says the token is missing for %j',
    (source) => {
      expect(() => parseEnv(source)).toThrow(EnvError);
      expect(() => parseEnv(source)).toThrow('DISCORD_TOKEN is missing');
    },
  );

  it('uses the default when an optional variable is blank', () => {
    expect(parseEnv({ DISCORD_TOKEN: 'abc', LOG_LEVEL: '' }).LOG_LEVEL).toBe('info');
  });

  it('lists every problem at once', () => {
    expect(() => parseEnv({ LOG_LEVEL: 'loud' })).toThrow(
      /DISCORD_TOKEN is missing[\s\S]*LOG_LEVEL is not valid/,
    );
  });

  it('never shows a value in the error', () => {
    let message = '';
    try {
      parseEnv({ DISCORD_TOKEN: 'secret-token', LOG_LEVEL: 'secret-level' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('LOG_LEVEL is not valid');
    expect(message).not.toContain('secret');
  });
});
