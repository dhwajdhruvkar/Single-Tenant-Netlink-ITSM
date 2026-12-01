-- Phase 11: reports aggregate "resolved in period"; measured 22 ms -> 5 ms at 50,000 tickets.
-- CreateIndex
CREATE INDEX "Ticket_resolvedAt_idx" ON "Ticket"("resolvedAt");
