import type { PreviewPick } from '../core/preview.js';
import type { Conversation, Preview, PreviewItem, PreviewProblem } from '../generated/prisma/client.js';
import type { Db } from './client.js';

export type SavedPreview = Preview & { items: SavedPreviewItem[] };
export type SavedPreviewItem = PreviewItem & { conversation: Conversation };

export interface PreviewResult {
  status: 'ready' | 'nothing_found' | 'stopped';
  problem: PreviewProblem | null;
  unreadChannelIds: string[];
  messagesRead: number;
  daysBack: number;
  picks: PreviewPick[];
}

/**
 * Saves that a preview is starting, unless one is running in this server. Then it says whose it is.
 * The lock makes this hold even while two copies of the bot overlap during a deploy.
 */
export async function startPreview(
  db: Db,
  preview: { serverId: string; userId: string; channelIds: string[]; audienceRoleId: string | null; daysBack: number },
  { previewStaleMs }: { previewStaleMs: number },
): Promise<{ id: string } | { runningFor: string }> {
  const { serverId } = preview;
  return db.$transaction(async (tx) => {
    const servers = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Server" WHERE id = ${serverId} FOR NO KEY UPDATE`;
    if (servers.length === 0) throw new Error('The server is not saved, so its preview cannot be');

    const now = new Date();
    const running = await tx.preview.findFirst({
      where: { serverId, status: 'running', aliveAt: { gt: new Date(now.getTime() - previewStaleMs) } },
      select: { userId: true },
    });
    if (running) return { runningFor: running.userId };
    await tx.preview.updateMany({
      where: { serverId, status: 'running' },
      data: { status: 'stopped', problem: 'interrupted', finishedAt: now },
    });
    return tx.preview.create({ data: { ...preview, startedAt: now, aliveAt: now }, select: { id: true } });
  });
}

/** Saves that a preview is still running. Returns false if it was ended or deleted in the meantime. */
export async function keepPreviewAlive(db: Db, id: string): Promise<boolean> {
  const { count } = await db.preview.updateMany({ where: { id, status: 'running' }, data: { aliveAt: new Date() } });
  return count > 0;
}

/** Saves the result. Returns false, and saves nothing, if the preview was ended or deleted in the meantime. */
export async function finishPreview(db: Db, id: string, result: PreviewResult): Promise<boolean> {
  const { picks, ...details } = result;
  return db.$transaction(async (tx) => {
    const { count } = await tx.preview.updateMany({
      where: { id, status: 'running' },
      data: { ...details, finishedAt: new Date() },
    });
    if (count === 0) return false;
    const { serverId } = await tx.preview.findUniqueOrThrow({ where: { id }, select: { serverId: true } });
    for (const [position, { kind, channelId, messages, summary, opening, link }] of picks.entries()) {
      const conversation = await tx.conversation.create({
        data: {
          serverId,
          channelId,
          summary: summary ?? '',
          messageIds: messages.map((message) => message.id),
          openingMessageId: opening?.messageId ?? null,
          openingType: opening?.type ?? 'none',
          firstActivityAt: new Date(messages[0]?.sentAt ?? 0),
          lastActivityAt: new Date(messages.at(-1)?.sentAt ?? 0),
        },
        select: { id: true },
      });
      await tx.previewItem.create({
        data: {
          conversationId: conversation.id,
          previewId: id,
          position,
          kind,
          linkMessageId: link.messageId,
          linkType: link.type,
        },
      });
    }
    return true;
  });
}

/**
 * The person's newest preview, or their newest with that status. One that was cut off partway comes
 * back as stopped.
 */
export async function loadLatestPreview(
  db: Db,
  { serverId, userId }: { serverId: string; userId: string },
  { previewStaleMs, previewExpiresMs }: { previewStaleMs: number; previewExpiresMs: number },
  status?: Preview['status'],
): Promise<SavedPreview | undefined> {
  const now = Date.now();
  const preview = await db.preview.findFirst({
    where: { serverId, userId, status, startedAt: { gt: new Date(now - previewExpiresMs) } },
    orderBy: { startedAt: 'desc' },
    include: { items: { orderBy: { position: 'asc' }, include: { conversation: true } } },
  });
  if (preview?.status === 'running' && preview.aliveAt.getTime() <= now - previewStaleMs) {
    return { ...preview, status: 'stopped', problem: 'interrupted' };
  }
  return preview ?? undefined;
}

/** Finds an item, but only for the person whose preview it's in. */
export async function loadPreviewItem(
  db: Db,
  { conversationId, serverId, userId }: { conversationId: string; serverId: string; userId: string },
  { previewExpiresMs }: { previewExpiresMs: number },
): Promise<SavedPreviewItem | undefined> {
  const startedAt = { gt: new Date(Date.now() - previewExpiresMs) };
  const item = await db.previewItem.findFirst({
    where: { conversationId, preview: { serverId, userId, startedAt } },
    include: { conversation: true },
  });
  return item ?? undefined;
}

/** Saves that someone opened an item. Every click counts, also from the same person. */
export async function savePreviewClick(db: Db, conversationId: string, userId: string): Promise<void> {
  await db.click.create({ data: { conversationId, userId, source: 'preview' } });
}
