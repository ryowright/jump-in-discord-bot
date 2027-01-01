-- CreateEnum
CREATE TYPE "PreviewStatus" AS ENUM ('running', 'ready', 'nothing_found', 'stopped');

-- CreateEnum
CREATE TYPE "PreviewProblem" AS ENUM ('ai_failed', 'limit_reached', 'out_of_time', 'discord_failed', 'interrupted');

-- CreateEnum
CREATE TYPE "PreviewItemKind" AS ENUM ('newcomer', 'question', 'conversation');

-- CreateTable
CREATE TABLE "Preview" (
    "id" UUID NOT NULL,
    "serverId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "PreviewStatus" NOT NULL DEFAULT 'running',
    "problem" "PreviewProblem",
    "channelIds" TEXT[],
    "audienceRoleId" TEXT,
    "unreadChannelIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "messagesRead" INTEGER NOT NULL DEFAULT 0,
    "daysBack" INTEGER NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "aliveAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Preview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreviewItem" (
    "conversationId" UUID NOT NULL,
    "previewId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "PreviewItemKind" NOT NULL,
    "linkMessageId" TEXT NOT NULL,
    "linkType" "OpeningType" NOT NULL,

    CONSTRAINT "PreviewItem_pkey" PRIMARY KEY ("conversationId")
);

-- CreateIndex
CREATE INDEX "Preview_serverId_userId_startedAt_idx" ON "Preview"("serverId", "userId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PreviewItem_previewId_position_key" ON "PreviewItem"("previewId", "position");

-- AddForeignKey
ALTER TABLE "Preview" ADD CONSTRAINT "Preview_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreviewItem" ADD CONSTRAINT "PreviewItem_previewId_fkey" FOREIGN KEY ("previewId") REFERENCES "Preview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreviewItem" ADD CONSTRAINT "PreviewItem_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
