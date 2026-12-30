-- CreateEnum
CREATE TYPE "ServerStatus" AS ENUM ('setting_up', 'live', 'paused');

-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('candidate', 'live', 'held_back', 'removed');

-- CreateEnum
CREATE TYPE "OpeningType" AS ENUM ('question', 'opinion', 'shared_experience', 'showcase', 'invite', 'none');

-- CreateEnum
CREATE TYPE "TestGroup" AS ENUM ('shown', 'held_back');

-- CreateEnum
CREATE TYPE "ClickSource" AS ENUM ('preview', 'trending');

-- CreateTable
CREATE TABLE "Server" (
    "id" TEXT NOT NULL,
    "status" "ServerStatus" NOT NULL DEFAULT 'setting_up',
    "trendingChannelId" TEXT,
    "teamChannelId" TEXT,
    "audienceRoleId" TEXT,
    "alertsOn" BOOLEAN NOT NULL DEFAULT true,
    "hourlyActivity" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "dailyPostHour" INTEGER,
    "installedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Server_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Channel" (
    "id" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "watched" BOOLEAN NOT NULL,
    "halfHourCounts" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "countsUpdatedAt" TIMESTAMPTZ(3),
    "busyBar" DOUBLE PRECISION NOT NULL DEFAULT 5,

    CONSTRAINT "Channel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "serverId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "messageIds" TEXT[],
    "openingMessageId" TEXT,
    "openingType" "OpeningType" NOT NULL DEFAULT 'none',
    "status" "ConversationStatus" NOT NULL DEFAULT 'candidate',
    "testGroup" "TestGroup",
    "firstActivityAt" TIMESTAMPTZ(3) NOT NULL,
    "lastActivityAt" TIMESTAMPTZ(3) NOT NULL,
    "qualifiedAt" TIMESTAMPTZ(3),
    "shownAt" TIMESTAMPTZ(3),
    "removedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Participant" (
    "conversationId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "firstMessageAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Participant_pkey" PRIMARY KEY ("conversationId","userId")
);

-- CreateTable
CREATE TABLE "TrendingPost" (
    "id" UUID NOT NULL,
    "serverId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "postedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "conversationIds" UUID[],

    CONSTRAINT "TrendingPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Click" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "source" "ClickSource" NOT NULL,
    "clickedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Click_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttributedReply" (
    "id" UUID NOT NULL,
    "clickId" UUID NOT NULL,
    "messageId" TEXT NOT NULL,
    "repliedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AttributedReply_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NewcomerAlert" (
    "id" UUID NOT NULL,
    "serverId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "repliedAt" TIMESTAMPTZ(3),

    CONSTRAINT "NewcomerAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OptOut" (
    "serverId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "OptOut_pkey" PRIMARY KEY ("serverId","userId")
);

-- CreateTable
CREATE TABLE "AiCall" (
    "id" UUID NOT NULL,
    "serverId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "tokensIn" INTEGER NOT NULL,
    "tokensOut" INTEGER NOT NULL,
    "costUsd" DECIMAL(12,6) NOT NULL,
    "calledAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyTotal" (
    "serverId" TEXT NOT NULL,
    "week" DATE NOT NULL,
    "itemsShown" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "replies" INTEGER NOT NULL DEFAULT 0,
    "newcomersAnswered" INTEGER NOT NULL DEFAULT 0,
    "questionsAnswered" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "WeeklyTotal_pkey" PRIMARY KEY ("serverId","week")
);

-- CreateTable
CREATE TABLE "TestResult" (
    "id" UUID NOT NULL,
    "serverId" TEXT NOT NULL,
    "week" DATE NOT NULL,
    "testGroup" "TestGroup" NOT NULL,
    "newPeople2h" INTEGER NOT NULL,
    "newPeople24h" INTEGER NOT NULL,

    CONSTRAINT "TestResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Channel_serverId_idx" ON "Channel"("serverId");

-- CreateIndex
CREATE INDEX "Conversation_serverId_lastActivityAt_idx" ON "Conversation"("serverId", "lastActivityAt");

-- CreateIndex
CREATE INDEX "Conversation_channelId_lastActivityAt_idx" ON "Conversation"("channelId", "lastActivityAt");

-- CreateIndex
CREATE UNIQUE INDEX "TrendingPost_messageId_key" ON "TrendingPost"("messageId");

-- CreateIndex
CREATE INDEX "TrendingPost_serverId_postedAt_idx" ON "TrendingPost"("serverId", "postedAt");

-- CreateIndex
CREATE INDEX "Click_conversationId_idx" ON "Click"("conversationId");

-- CreateIndex
CREATE INDEX "AttributedReply_clickId_idx" ON "AttributedReply"("clickId");

-- CreateIndex
CREATE UNIQUE INDEX "NewcomerAlert_serverId_userId_key" ON "NewcomerAlert"("serverId", "userId");

-- CreateIndex
CREATE INDEX "AiCall_serverId_calledAt_idx" ON "AiCall"("serverId", "calledAt");

-- CreateIndex
CREATE INDEX "TestResult_serverId_week_idx" ON "TestResult"("serverId", "week");

-- AddForeignKey
ALTER TABLE "Channel" ADD CONSTRAINT "Channel_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Participant" ADD CONSTRAINT "Participant_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrendingPost" ADD CONSTRAINT "TrendingPost_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Click" ADD CONSTRAINT "Click_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttributedReply" ADD CONSTRAINT "AttributedReply_clickId_fkey" FOREIGN KEY ("clickId") REFERENCES "Click"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NewcomerAlert" ADD CONSTRAINT "NewcomerAlert_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptOut" ADD CONSTRAINT "OptOut_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCall" ADD CONSTRAINT "AiCall_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyTotal" ADD CONSTRAINT "WeeklyTotal_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestResult" ADD CONSTRAINT "TestResult_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server"("id") ON DELETE CASCADE ON UPDATE CASCADE;
