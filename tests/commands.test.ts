import { MessageFlags, type Interaction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db/client.js';
import type { Command } from '../src/discord/commands/command.js';
import { commands } from '../src/discord/commands/index.js';
import { ping } from '../src/discord/commands/ping.js';
import { setup } from '../src/discord/commands/setup.js';
import { handleInteraction } from '../src/discord/handle-interaction.js';
import { createPreviewRuns } from '../src/discord/preview-runs.js';
import { createLogger } from '../src/logger.js';

const logger = createLogger('silent');
const context = { db: {} as Db, logger, previews: createPreviewRuns({} as Db, logger) };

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
    isMessageComponent: () => false,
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

  it('includes every command', () => {
    expect(commands).toEqual([ping, setup]);
  });
});

describe('handleInteraction', () => {
  it('answers /ping privately', async () => {
    const { interaction, reply } = fakeInteraction('ping');
    await handleInteraction(interaction, commands, context);
    expect(reply).toHaveBeenCalledExactlyOnceWith({
      content: expect.stringContaining('Pong') as string,
      flags: MessageFlags.Ephemeral,
    });
  });

  it('ignores anything that is not a command, button or menu', async () => {
    const { interaction, reply } = fakeInteraction('ping', { isChatInputCommand: () => false });
    await handleInteraction(interaction, commands, context);
    expect(reply).not.toHaveBeenCalled();
  });

  it('explains an unknown command', async () => {
    const { interaction, reply } = fakeInteraction('old-command');
    await handleInteraction(interaction, commands, context);
    expect(reply.mock.calls[0]?.[0]).toMatchObject({
      content: expect.stringContaining('don’t know') as string,
    });
  });

  it('tells the user when a command fails', async () => {
    const { interaction, reply } = fakeInteraction('broken');
    await handleInteraction(interaction, [broken], context);
    expect(reply.mock.calls[0]?.[0]).toMatchObject({
      content: expect.stringContaining('went wrong') as string,
      flags: MessageFlags.Ephemeral,
    });
  });

  it('follows up instead of replying twice', async () => {
    const { interaction, reply, followUp } = fakeInteraction('broken', { replied: true });
    await handleInteraction(interaction, [broken], context);
    expect(reply).not.toHaveBeenCalled();
    expect(followUp).toHaveBeenCalledOnce();
  });

  describe('buttons and menus', () => {
    const component = (customId: string) =>
      fakeInteraction('', { customId, isChatInputCommand: () => false, isMessageComponent: () => true });
    const handleComponent = vi.fn<() => Promise<void>>().mockResolvedValue();
    const clickable: Command = { ...broken, handleComponent };

    it('go to the command they belong to', async () => {
      const { interaction, reply } = component('broken:action');
      await handleInteraction(interaction, [ping, clickable], context);
      expect(handleComponent).toHaveBeenCalledExactlyOnceWith(interaction, context);
      expect(reply).not.toHaveBeenCalled();
    });

    it.each(['gone:action', 'ping:action'])('get a private answer when nothing handles %s', async (id) => {
      const { interaction, reply } = component(id);
      await handleInteraction(interaction, [ping, clickable], context);
      expect(reply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ flags: MessageFlags.Ephemeral }));
    });

    it('tell the user when they fail', async () => {
      handleComponent.mockRejectedValueOnce(new Error('boom'));
      const { interaction, reply } = component('broken:action');
      await handleInteraction(interaction, [clickable], context);
      expect(reply.mock.calls[0]?.[0]).toMatchObject({
        content: expect.stringContaining('went wrong') as string,
        flags: MessageFlags.Ephemeral,
      });
    });
  });

  it('survives when the error reply fails too', async () => {
    const { interaction } = fakeInteraction('broken', {
      reply: () => Promise.reject(new Error('Unknown interaction')),
    });
    await expect(handleInteraction(interaction, [broken], context)).resolves.toBeUndefined();
  });
});
