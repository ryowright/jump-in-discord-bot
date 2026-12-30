import { MessageFlags, type Interaction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import type { Command } from '../src/discord/commands/command.js';
import { commands } from '../src/discord/commands/index.js';
import { ping } from '../src/discord/commands/ping.js';
import { handleInteraction } from '../src/discord/handle-interaction.js';
import { createLogger } from '../src/logger.js';

const logger = createLogger('silent');

function fakeInteraction(commandName: string, state: object = {}) {
  const calls = {
    reply: vi.fn<(message: object) => Promise<void>>().mockResolvedValue(),
    followUp: vi.fn<(message: object) => Promise<void>>().mockResolvedValue(),
  };
  const interaction = {
    commandName,
    replied: false,
    deferred: false,
    isChatInputCommand: () => true,
    ...calls,
    ...state,
  } as unknown as Interaction;
  return { interaction, ...calls };
}

const broken: Command = {
  data: { name: 'broken', description: 'Always fails' },
  execute: () => Promise.reject(new Error('boom')),
};

describe('command list', () => {
  it('has unique names', () => {
    const names = commands.map(({ data }) => data.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('includes /ping', () => {
    expect(commands).toContain(ping);
  });
});

describe('handleInteraction', () => {
  it('answers /ping privately', async () => {
    const { interaction, reply } = fakeInteraction('ping');
    await handleInteraction(interaction, commands, logger);
    expect(reply).toHaveBeenCalledExactlyOnceWith({
      content: expect.stringContaining('Pong') as string,
      flags: MessageFlags.Ephemeral,
    });
  });

  it('ignores anything that is not a slash command', async () => {
    const { interaction, reply } = fakeInteraction('ping', { isChatInputCommand: () => false });
    await handleInteraction(interaction, commands, logger);
    expect(reply).not.toHaveBeenCalled();
  });

  it('explains an unknown command', async () => {
    const { interaction, reply } = fakeInteraction('old-command');
    await handleInteraction(interaction, commands, logger);
    expect(reply.mock.calls[0]?.[0]).toMatchObject({
      content: expect.stringContaining('don’t know') as string,
    });
  });

  it('tells the user when a command fails', async () => {
    const { interaction, reply } = fakeInteraction('broken');
    await handleInteraction(interaction, [broken], logger);
    expect(reply.mock.calls[0]?.[0]).toMatchObject({
      content: expect.stringContaining('went wrong') as string,
      flags: MessageFlags.Ephemeral,
    });
  });

  it('follows up instead of replying twice', async () => {
    const { interaction, reply, followUp } = fakeInteraction('broken', { replied: true });
    await handleInteraction(interaction, [broken], logger);
    expect(reply).not.toHaveBeenCalled();
    expect(followUp).toHaveBeenCalledOnce();
  });

  it('survives when the error reply fails too', async () => {
    const { interaction } = fakeInteraction('broken', {
      reply: () => Promise.reject(new Error('Unknown interaction')),
    });
    await expect(handleInteraction(interaction, [broken], logger)).resolves.toBeUndefined();
  });
});
