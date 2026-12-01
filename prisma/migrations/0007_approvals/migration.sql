-- Release 2 (15.2): ticket approvals (requester's manager, one step) behind APPROVALS_ENABLED
-- AlterEnum
ALTER TYPE "HoldReason" ADD VALUE 'awaiting_approval';

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "requiresApproval" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Approval" (
    "id" UUID NOT NULL,
    "ticketId" UUID NOT NULL,
    "approverEmployeeId" UUID NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 1,
    "state" "ApprovalState" NOT NULL DEFAULT 'pending',
    "comment" TEXT,
    "requestedById" UUID NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Approval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Approval_approverEmployeeId_state_createdAt_idx" ON "Approval"("approverEmployeeId", "state", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Approval_ticketId_approverEmployeeId_step_key" ON "Approval"("ticketId", "approverEmployeeId", "step");

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_approverEmployeeId_fkey" FOREIGN KEY ("approverEmployeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
