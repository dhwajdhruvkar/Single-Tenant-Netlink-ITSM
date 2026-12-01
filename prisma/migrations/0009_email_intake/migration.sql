-- Release 2 (15.4): email intake bookkeeping (behind EMAIL_INTAKE_ENABLED)
-- CreateEnum
CREATE TYPE "InboundEmailStatus" AS ENUM ('processed', 'held', 'ignored', 'failed');

-- CreateTable
CREATE TABLE "InboundEmail" (
    "id" UUID NOT NULL,
    "internetMessageId" TEXT NOT NULL,
    "graphMessageId" TEXT NOT NULL,
    "conversationId" TEXT,
    "fromAddress" TEXT NOT NULL,
    "fromName" TEXT,
    "subject" VARCHAR(300) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "status" "InboundEmailStatus" NOT NULL,
    "reason" TEXT,
    "ticketId" UUID,
    "bodyText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByEmployeeId" UUID,

    CONSTRAINT "InboundEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InboundEmail_internetMessageId_key" ON "InboundEmail"("internetMessageId");

-- CreateIndex
CREATE INDEX "InboundEmail_status_createdAt_idx" ON "InboundEmail"("status", "createdAt");

-- CreateIndex
CREATE INDEX "InboundEmail_conversationId_idx" ON "InboundEmail"("conversationId");

