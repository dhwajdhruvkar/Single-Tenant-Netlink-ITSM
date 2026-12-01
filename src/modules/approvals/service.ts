import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { writeAudit } from "@/modules/audit/auditWriter";
import type { Actor } from "@/modules/identity/actor";
import { isGuid } from "@/modules/identity/claims";
import { can } from "@/modules/identity/permissions";
import { enqueueJobs } from "@/modules/jobs/enqueue";
import { pausePatch } from "@/modules/sla/pause";
import { calendarForPolicy } from "@/modules/sla/policy";
import { applyVersioned, loadTicketSettings, recordEvent } from "@/modules/tickets/ops";
import { systemClock, type Clock } from "@/platform/clock";
import { AppError, ForbiddenError, NotFoundError } from "@/platform/errors";

/** 409 with its own code, like STALE_VERSION, so a client can tell "already decided" from other conflicts. */
const closed = () => new AppError(409, "APPROVAL_CLOSED", "This approval was already decided or withdrawn.");

// Ticket approvals (Release 2, 15.2). The company's approval process is unconfirmed, so these are the DEFAULTS ([OPEN]), all behind
// APPROVALS_ENABLED (off) and a per-category switch (Category.requiresApproval, off):
//  - one step; the approver is the requester's manager as synced from the directory (Employee.managerId);
//  - the ticket is created as usual, then immediately put on hold ("awaiting approval"); the clock is paused while it waits;
//  - approve: the ticket continues (assigned if it has an assignee, otherwise new) and the group is told; reject: the ticket is cancelled and the
//    requester sees the reason (a reason is required);
//  - if the requester has no usable manager, or would approve themself, NOTHING is blocked: the ticket proceeds and an `approval_skipped` event
//    records why, so a missing directory field never traps a request;
//  - only the named approver can decide; nobody can resume or resolve the ticket while it waits (only cancel it);
//  - no reminders, expiry, delegation, out-of-office handling or multi-step chains.

export const ApprovalDecision = z
  .object({ decision: z.enum(["approved", "rejected"]), comment: z.string().trim().max(1000).optional() })
  .strict()
  .refine((v) => v.decision === "approved" || (v.comment !== undefined && v.comment.length >= 3), { message: "Please give a reason (at least 3 characters) when you reject.", path: ["comment"] });

export interface ApprovalDeps { db: PrismaClient; clock?: Clock; audit?: typeof writeAudit }
type Tx = Prisma.TransactionClient;

// ---------- creating (called from createTicket, inside its transaction) ----------

export type Plan = { approverId: string } | { skip: "no_manager" | "self" | "manager_unavailable" };

export async function planApproval(tx: Tx, requesterId: string): Promise<Plan> {
  const r = await tx.employee.findUnique({ where: { id: requesterId }, select: { managerId: true } });
  if (!r?.managerId) return { skip: "no_manager" };
  if (r.managerId === requesterId) return { skip: "self" };
  const m = await tx.employee.findUnique({ where: { id: r.managerId }, select: { accountEnabled: true, isEligible: true, directoryDeletedAt: true } });
  if (!m || !m.accountEnabled || !m.isEligible || m.directoryDeletedAt) return { skip: "manager_unavailable" };
  return { approverId: r.managerId };
}

/** Puts a just-created ticket on hold for approval (returns true), or records why it was not needed (returns false). */
export async function requestApprovalForNewTicket(
  tx: Tx,
  a: { enabled: boolean; categoryRequires: boolean; ticketId: string; fromStatus: string; requesterId: string; requestedById: string; now: Date; audit: typeof writeAudit; requestId?: string },
): Promise<boolean> {
  if (!a.enabled || !a.categoryRequires) return false;
  const plan = await planApproval(tx, a.requesterId);
  if ("skip" in plan) {
    await recordEvent(tx, { ticketId: a.ticketId, type: "approval_skipped", actorEmployeeId: null, data: { reason: plan.skip } });
    await a.audit(tx, { action: "approval.skipped", actorType: "system", entityType: "ticket", entityId: a.ticketId, ticketId: a.ticketId, requestId: a.requestId, changes: { reason: plan.skip } });
    return false;
  }
  const approval = await tx.approval.create({ data: { ticketId: a.ticketId, approverEmployeeId: plan.approverId, requestedById: a.requestedById } });
  // The clock is stopped from the moment of creation: waiting for a decision is not the service desk's time.
  await tx.ticket.update({ where: { id: a.ticketId }, data: { status: "on_hold", holdReason: "awaiting_approval", slaPausedAt: a.now } });
  await recordEvent(tx, { ticketId: a.ticketId, type: "status_changed", actorEmployeeId: null, fromValue: a.fromStatus, toValue: "on_hold", data: { holdReason: "awaiting_approval", via: "approval" } });
  await recordEvent(tx, { ticketId: a.ticketId, type: "approval_requested", actorEmployeeId: a.requestedById, toValue: plan.approverId, data: { approvalId: approval.id } });
  await a.audit(tx, { action: "approval.request", actorType: "user", actorEmployeeId: a.requestedById, entityType: "approval", entityId: approval.id, ticketId: a.ticketId, requestId: a.requestId, changes: { approverEmployeeId: plan.approverId } });
  await enqueueJobs(tx, [{ kind: "notify.approval_requested", dedupeKey: `${approval.id}:requested`, payload: { ticketId: a.ticketId, approvalId: approval.id } }]);
  return true;
}

/** Withdraw any open approval when the ticket is cancelled by someone other than the approver. */
export async function cancelPendingApprovals(tx: Tx, ticketId: string, now: Date): Promise<number> {
  const r = await tx.approval.updateMany({ where: { ticketId, state: "pending" }, data: { state: "cancelled", decidedAt: now } });
  return r.count;
}

// ---------- deciding ----------

export async function decideApproval(deps: ApprovalDeps, actor: Actor, id: string, input: z.infer<typeof ApprovalDecision>, requestId?: string): Promise<{ id: string; state: string; ticketReference: string; ticketStatus: string }> {
  if (!can(actor.role, "approval.decide")) throw new ForbiddenError();
  if (!isGuid(id)) throw new NotFoundError();
  const now = (deps.clock ?? systemClock).now();
  const audit = deps.audit ?? writeAudit;
  return deps.db.$transaction(async (tx) => {
    const a = await tx.approval.findUnique({ where: { id }, include: { ticket: true } });
    // Somebody else's approval looks exactly like one that does not exist.
    if (!a || a.approverEmployeeId !== actor.employeeId) throw new NotFoundError();
    if (a.state !== "pending") throw closed();
    const claimed = await tx.approval.updateMany({ where: { id, state: "pending" }, data: { state: input.decision, comment: input.comment ?? null, decidedAt: now } });
    if (claimed.count !== 1) throw closed();

    const t = a.ticket;
    const approved = input.decision === "approved";
    const next = approved ? (t.assigneeEmployeeId ? "assigned" : "new") : "cancelled";
    const calendar = await calendarForPolicy(tx, t.slaPolicyId);
    const settings = await loadTicketSettings(tx);
    const pause = pausePatch(
      { status: t.status, slaPausedAt: t.slaPausedAt, slaPausedMinutes: t.slaPausedMinutes, responseDueAt: t.responseDueAt, resolveDueAt: t.resolveDueAt, firstRespondedAt: t.firstRespondedAt },
      { status: next, holdReason: null }, now, calendar, settings.pausingHoldReasons,
    );
    const updated = await applyVersioned(tx, t, t.version, { status: next, holdReason: null, ...pause });
    await recordEvent(tx, { ticketId: t.id, type: "approval_decided", actorEmployeeId: actor.employeeId, toValue: input.decision, data: { approvalId: id } });
    await recordEvent(tx, { ticketId: t.id, type: "status_changed", actorEmployeeId: actor.employeeId, fromValue: t.status, toValue: next, data: { via: "approval" } });
    await audit(tx, { action: "approval.decide", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "approval", entityId: id, ticketId: t.id, requestId, changes: { state: ["pending", input.decision] } });
    await enqueueJobs(tx, [
      { kind: "notify.approval_decided", dedupeKey: `${id}:decided`, payload: { ticketId: t.id, approvalId: id } },
      ...(approved ? [{ kind: "notify.ticket_assigned", dedupeKey: `${t.id}:assigned-after-approval`, payload: { ticketId: t.id, assignmentGroupId: t.assignmentGroupId, assigneeEmployeeId: t.assigneeEmployeeId, actorEmployeeId: actor.employeeId } }] : []),
    ]);
    return { id, state: input.decision, ticketReference: updated.reference, ticketStatus: updated.status };
  });
}

// ---------- reading ----------

export interface ApprovalDTO {
  id: string; state: string; comment: string | null; createdAt: string; decidedAt: string | null;
  ticket: { reference: string; subject: string; description: string; priority: string; requesterName: string; requesterDepartment: string | null; createdAt: string; status: string };
}
const MAX_DESCRIPTION = 2000;

/** The approvals addressed to this person (never anybody else's). Pending first, newest first. */
export async function listMyApprovals(db: Pick<PrismaClient, "approval">, actor: Actor, opts: { pendingOnly?: boolean } = {}): Promise<ApprovalDTO[]> {
  const rows = await db.approval.findMany({
    where: { approverEmployeeId: actor.employeeId, ...(opts.pendingOnly ? { state: "pending" } : {}), ticket: { archivedAt: null } },
    orderBy: [{ createdAt: "desc" }], take: 100,
    include: { ticket: { select: { reference: true, subject: true, description: true, priority: true, requesterName: true, requesterDepartment: true, createdAt: true, status: true } } },
  });
  rows.sort((a, b) => Number(b.state === "pending") - Number(a.state === "pending"));
  return rows.map((r) => ({
    id: r.id, state: r.state, comment: r.comment, createdAt: r.createdAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null,
    ticket: { ...r.ticket, description: r.ticket.description.length > MAX_DESCRIPTION ? `${r.ticket.description.slice(0, MAX_DESCRIPTION)}…` : r.ticket.description, createdAt: r.ticket.createdAt.toISOString() },
  }));
}

export const countMyPending = (db: Pick<PrismaClient, "approval">, actor: Actor) => db.approval.count({ where: { approverEmployeeId: actor.employeeId, state: "pending", ticket: { archivedAt: null } } });

/** The latest approval on a ticket, for the ticket page. */
export async function approvalForTicket(db: Pick<PrismaClient, "approval">, ticketId: string): Promise<{ state: string; approverName: string; decidedAt: string | null; comment: string | null } | null> {
  const a = await db.approval.findFirst({ where: { ticketId }, orderBy: { createdAt: "desc" }, include: { approver: { select: { displayName: true } } } });
  return a ? { state: a.state, approverName: a.approver.displayName, decidedAt: a.decidedAt?.toISOString() ?? null, comment: a.comment } : null;
}
