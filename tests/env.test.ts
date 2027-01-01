import { describe, expect, it } from 'vitest';
import { aiEnvSchema, botEnvSchema, discordEnvSchema, EnvError, parseEnv } from '../src/config/env.js';

describe('parseEnv', () => {
  it('returns the checked variables and defaults the log level to info', () => {
    expect(parseEnv(discordEnvSchema, { DISCORD_TOKEN: 'abc', UNRELATED: 'x' })).toEqual({
      DISCORD_TOKEN: 'abc',
      LOG_LEVEL: 'info',
    });
  });

  it.each([{}, { DISCORD_TOKEN: '' }, { DISCORD_TOKEN: '  ' }, { DISCORD_TOKEN: undefined }])(
    'says the token is missing for %j',
    (source) => {
      expect(() => parseEnv(discordEnvSchema, source)).toThrow(EnvError);
      expect(() => parseEnv(discordEnvSchema, source)).toThrow('DISCORD_TOKEN is missing');
    },
  );

  it('uses the default when an optional variable is blank', () => {
    expect(parseEnv(discordEnvSchema, { DISCORD_TOKEN: 'abc', LOG_LEVEL: '' }).LOG_LEVEL).toBe('info');
  });

  it('lists every problem at once', () => {
    expect(() => parseEnv(discordEnvSchema, { LOG_LEVEL: 'loud' })).toThrow(
      /DISCORD_TOKEN is missing[\s\S]*LOG_LEVEL is not valid/,
    );
  });

  it('never shows a value in the error', () => {
    let message = '';
    try {
      parseEnv(discordEnvSchema, { DISCORD_TOKEN: 'secret-token', LOG_LEVEL: 'secret-level' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('LOG_LEVEL is not valid');
    expect(message).not.toContain('secret');
  });
});

describe('botEnvSchema', () => {
  const token = { DISCORD_TOKEN: 'abc' };

  it.each(['postgresql://u:p@localhost:5432/db', 'postgres://u:p@postgres.railway.internal:5432/db'])(
    'accepts %s',
    (DATABASE_URL) => {
      expect(parseEnv(botEnvSchema, { ...token, DATABASE_URL }).DATABASE_URL).toBe(DATABASE_URL);
    },
  );

  it('says the database URL is missing', () => {
    expect(() => parseEnv(botEnvSchema, token)).toThrow('DATABASE_URL is missing');
  });

  it.each(['mysql://u:secret@localhost/db', 'secret'])('rejects %s without showing it', (DATABASE_URL) => {
    let message = '';
    try {
      parseEnv(botEnvSchema, { ...token, DATABASE_URL });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('DATABASE_URL is not valid: must start with postgresql://');
    expect(message).not.toContain('secret');
  });

  it('doesn’t need the AI key to stay online', () => {
    expect(() => parseEnv(aiEnvSchema, {})).toThrow('ANTHROPIC_API_KEY is missing');
    const env = { DISCORD_TOKEN: 'abc', DATABASE_URL: 'postgresql://localhost/db' };
    expect(parseEnv(botEnvSchema, { ...env, ANTHROPIC_API_KEY: '' })).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(parseEnv(botEnvSchema, { ...env, ANTHROPIC_API_KEY: 'key' }).ANTHROPIC_API_KEY).toBe('key');
  });
});
