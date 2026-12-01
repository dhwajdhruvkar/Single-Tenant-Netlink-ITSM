-- Release 2 (15.3): change management (behind CHANGES_ENABLED). One manual addition: a CHECK that a planned window ends after it starts.
-- CreateEnum
CREATE TYPE "ChangeType" AS ENUM ('standard', 'normal', 'emergency');

-- CreateEnum
CREATE TYPE "ChangeStatus" AS ENUM ('draft', 'submitted', 'approved', 'rejected', 'scheduled', 'implementing', 'completed', 'failed', 'closed', 'cancelled');

-- CreateTable
CREATE TABLE "ChangeRequest" (
    "id" UUID NOT NULL,
    "number" BIGSERIAL NOT NULL,
    "reference" TEXT NOT NULL,
    "type" "ChangeType" NOT NULL,
    "status" "ChangeStatus" NOT NULL DEFAULT 'draft',
    "risk" "Level" NOT NULL,
    "impact" "Level" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "implementationPlan" TEXT,
    "backoutPlan" TEXT,
    "testPlan" TEXT,
    "plannedStart" TIMESTAMP(3),
    "plannedEnd" TIMESTAMP(3),
    "actualStart" TIMESTAMP(3),
    "actualEnd" TIMESTAMP(3),
    "requestedById" UUID NOT NULL,
    "ownerEmployeeId" UUID,
    "assignmentGroupId" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "ChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeApproval" (
    "id" UUID NOT NULL,
    "changeId" UUID NOT NULL,
    "approverEmployeeId" UUID NOT NULL,
    "state" "ApprovalState" NOT NULL DEFAULT 'pending',
    "comment" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChangeApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeTicketLink" (
    "changeId" UUID NOT NULL,
    "ticketId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChangeTicketLink_pkey" PRIMARY KEY ("changeId","ticketId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChangeRequest_number_key" ON "ChangeRequest"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ChangeRequest_reference_key" ON "ChangeRequest"("reference");

-- CreateIndex
CREATE INDEX "ChangeRequest_status_plannedStart_idx" ON "ChangeRequest"("status", "plannedStart");

-- CreateIndex
CREATE INDEX "ChangeRequest_plannedStart_plannedEnd_idx" ON "ChangeRequest"("plannedStart", "plannedEnd");

-- CreateIndex
CREATE INDEX "ChangeApproval_approverEmployeeId_state_idx" ON "ChangeApproval"("approverEmployeeId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "ChangeApproval_changeId_approverEmployeeId_key" ON "ChangeApproval"("changeId", "approverEmployeeId");

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_ownerEmployeeId_fkey" FOREIGN KEY ("ownerEmployeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_assignmentGroupId_fkey" FOREIGN KEY ("assignmentGroupId") REFERENCES "AssignmentGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeApproval" ADD CONSTRAINT "ChangeApproval_changeId_fkey" FOREIGN KEY ("changeId") REFERENCES "ChangeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeApproval" ADD CONSTRAINT "ChangeApproval_approverEmployeeId_fkey" FOREIGN KEY ("approverEmployeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeTicketLink" ADD CONSTRAINT "ChangeTicketLink_changeId_fkey" FOREIGN KEY ("changeId") REFERENCES "ChangeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeTicketLink" ADD CONSTRAINT "ChangeTicketLink_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Manual: planned and actual windows must make sense
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_planned_window_check" CHECK ("plannedStart" IS NULL OR "plannedEnd" IS NULL OR "plannedEnd" > "plannedStart");
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_actual_window_check" CHECK ("actualStart" IS NULL OR "actualEnd" IS NULL OR "actualEnd" >= "actualStart");
