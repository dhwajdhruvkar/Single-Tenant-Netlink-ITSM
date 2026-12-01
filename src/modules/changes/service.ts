import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { writeAudit } from "@/modules/audit/auditWriter";
import type { Actor } from "@/modules/identity/actor";
import { isGuid } from "@/modules/identity/claims";
import { can } from "@/modules/identity/permissions";
import { atLeast } from "@/modules/identity/roleMapping";
import { visibleTicketsWhere } from "@/modules/tickets/access";
import { enqueueJobs } from "@/modules/jobs/enqueue";
import { systemClock, type Clock } from "@/platform/clock";
import { AppError, ConflictError, ForbiddenError, NotFoundError, StaleVersionError, UnprocessableError, ValidationError } from "@/platform/errors";
import type { PolicyOptions } from "@/modules/identity/permissions";

// Change management (Release 2, 15.3). The company's change process is unconfirmed, so this is a DEFAULT ([OPEN]); see docs/modules/change-management.md.
// Off unless CHANGES_ENABLED. Summary of the defaults:
//  - agents and above see and raise changes; employees never see them;
//  - types: standard (pre-approved: submitting approves it), normal (the CAB decides), emergency (one CAB approval is enough);
//  - the CAB is a list of people an admin sets (CompanySetting "change.cabEmployeeIds"); the requester never votes on their own change;
//  - normal: approved when MORE THAN HALF of the CAB approve, rejected as soon as half or more reject; emergency: approved by the first approval, rejected only if all reject;
//  - lifecycle: draft > submitted > approved|rejected > scheduled > implementing > completed|failed > closed, plus withdraw, rework and cancel;
//  - only the requester, the owner, or a manager can move a change along; the CAB votes, nothing else;
//  - an overlapping window is shown as a conflict on the calendar but never blocks anything.

export type ChangeStatus = "draft" | "submitted" | "approved" | "rejected" | "scheduled" | "implementing" | "completed" | "failed" | "closed" | "cancelled";
export type ChangeType = "standard" | "normal" | "emergency";
export const CAB_KEY = "change.cabEmployeeIds";
export const MAX_CAB = 20;

const when = z.string().datetime({ offset: true }).transform((s) => new Date(s));
const fields = {
  type: z.enum(["standard", "normal", "emergency"]),
  risk: z.enum(["low", "medium", "high"]),
  impact: z.enum(["low", "medium", "high"]),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(1).max(20_000),
  implementationPlan: z.string().trim().max(20_000).nullable(),
  backoutPlan: z.string().trim().max(20_000).nullable(),
  testPlan: z.string().trim().max(20_000).nullable(),
  plannedStart: when.nullable(),
  plannedEnd: when.nullable(),
  ownerEmployeeId: z.string().uuid().nullable(),
  assignmentGroupId: z.string().uuid().nullable(),
};
export const ChangeCreate = z.object({ type: fields.type, risk: fields.risk, impact: fields.impact, title: fields.title, description: fields.description, implementationPlan: fields.implementationPlan.optional(), backoutPlan: fields.backoutPlan.optional(), testPlan: fields.testPlan.optional(), plannedStart: fields.plannedStart.optional(), plannedEnd: fields.plannedEnd.optional(), ownerEmployeeId: fields.ownerEmployeeId.optional(), assignmentGroupId: fields.assignmentGroupId.optional() }).strict();
export const ChangeUpdate = z.object(fields).partial().extend({ version: z.number().int().min(0) }).strict();
export const ChangeTransition = z.object({ version: z.number().int().min(0), to: z.enum(["draft", "submitted", "scheduled", "implementing", "completed", "failed", "closed", "cancelled"]), note: z.string().trim().max(2000).optional() }).strict();
export const ChangeDecision = z.object({ decision: z.enum(["approved", "rejected"]), comment: z.string().trim().max(1000).optional() }).strict()
  .refine((v) => v.decision === "approved" || (v.comment !== undefined && v.comment.length >= 3), { message: "Please give a reason (at least 3 characters) when you reject.", path: ["comment"] });
export const ChangeTicketLinkInput = z.object({ ticketReference: z.string().trim().regex(/^[A-Z]{3}\d{7}$/, "Use a ticket reference like INC0000042.") }).strict();
export const CabUpdate = z.object({ employeeIds: z.array(z.string().uuid()).max(MAX_CAB) }).strict();

export interface Deps { db: PrismaClient; clock?: Clock; audit?: typeof writeAudit }
type Tx = Prisma.TransactionClient;

const pad = (n: bigint | number) => `CHG${n.toString().padStart(7, "0")}`;
const TERMINAL: ChangeStatus[] = ["closed", "cancelled"];

/** Allowed moves by hand (the CAB's vote moves submitted to approved/rejected). */
const MOVES: Record<string, ChangeStatus[]> = {
  draft: ["submitted", "cancelled"],
  submitted: ["draft", "cancelled"], // withdraw / cancel
  approved: ["scheduled", "implementing", "cancelled"], // implementing straight from approved only for emergency (checked below)
  rejected: ["draft", "closed"],
  scheduled: ["implementing", "cancelled"],
  implementing: ["completed", "failed"],
  completed: ["closed"],
  failed: ["closed"],
  closed: [], cancelled: [],
};

function viewer(actor: Actor) { if (!can(actor.role, "change.view")) throw new ForbiddenError(); }
function creator(actor: Actor) { if (!can(actor.role, "change.create")) throw new ForbiddenError(); }
const isOwnerish = (actor: Actor, c: { requestedById: string; ownerEmployeeId: string | null }) => c.requestedById === actor.employeeId || c.ownerEmployeeId === actor.employeeId || can(actor.role, "change.manage");

// ---------- the CAB ----------

export async function getCab(db: Pick<PrismaClient, "companySetting">): Promise<string[]> {
  const row = await db.companySetting.findUnique({ where: { key: CAB_KEY } });
  return Array.isArray(row?.value) ? (row!.value as unknown[]).filter((x): x is string => typeof x === "string" && isGuid(x)) : [];
}

export async function listCab(db: Pick<PrismaClient, "companySetting" | "employee">, actor: Actor) {
  if (!can(actor.role, "config.manage")) throw new ForbiddenError();
  const ids = await getCab(db);
  const people = await db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, mail: true } });
  return ids.map((id) => people.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
}

export async function setCab(deps: Deps, actor: Actor, input: z.infer<typeof CabUpdate>, requestId?: string) {
  if (!can(actor.role, "config.manage")) throw new ForbiddenError();
  const ids = [...new Set(input.employeeIds)];
  return deps.db.$transaction(async (tx) => {
    const accounts = await tx.userAccount.findMany({ where: { employeeId: { in: ids }, status: "active", employee: { accountEnabled: true, isEligible: true, directoryDeletedAt: null } }, select: { employeeId: true, role: true } });
    const bad = ids.filter((id) => { const a = accounts.find((x) => x.employeeId === id); return !a || !atLeast(a.role, "agent"); });
    if (bad.length) throw new UnprocessableError("CAB_MEMBER_INVALID", "Every CAB member must be an active agent, manager or admin who has signed in.", { count: bad.length });
    const before = await getCab(tx);
    await tx.companySetting.upsert({ where: { key: CAB_KEY }, create: { key: CAB_KEY, value: ids, updatedById: actor.employeeId }, update: { value: ids, updatedById: actor.employeeId } });
    await (deps.audit ?? writeAudit)(tx, { action: "change.cab_update", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "change_settings", requestId, changes: { members: [before.length, ids.length] } });
    return { count: ids.length };
  });
}

// ---------- reading ----------

export interface ChangeSummary { id: string; reference: string; type: ChangeType; status: ChangeStatus; risk: string; impact: string; title: string; plannedStart: string | null; plannedEnd: string | null; owner: string | null; updatedAt: string }
const sel = { id: true, reference: true, type: true, status: true, risk: true, impact: true, title: true, plannedStart: true, plannedEnd: true, updatedAt: true, owner: { select: { displayName: true } } } as const;
const summary = (c: Prisma.ChangeRequestGetPayload<{ select: typeof sel }>): ChangeSummary => ({ id: c.id, reference: c.reference, type: c.type, status: c.status, risk: c.risk, impact: c.impact, title: c.title, plannedStart: c.plannedStart?.toISOString() ?? null, plannedEnd: c.plannedEnd?.toISOString() ?? null, owner: c.owner?.displayName ?? null, updatedAt: c.updatedAt.toISOString() });

export async function listChanges(db: Pick<PrismaClient, "changeRequest">, actor: Actor, opts: { status?: ChangeStatus; q?: string } = {}): Promise<ChangeSummary[]> {
  viewer(actor);
  const q = opts.q?.trim().slice(0, 100);
  const rows = await db.changeRequest.findMany({
    where: { archivedAt: null, ...(opts.status ? { status: opts.status } : {}), ...(q ? { OR: [{ reference: { equals: q.toUpperCase() } }, { title: { contains: q, mode: "insensitive" } }] } : {}) },
    orderBy: [{ updatedAt: "desc" }], take: 200, select: sel,
  });
  return rows.map(summary);
}

/** Pure: which changes' planned windows overlap (touching ends do not count). */
export function findConflicts<T extends { reference: string; plannedStart: string | null; plannedEnd: string | null }>(items: T[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const dated = items.filter((i) => i.plannedStart && i.plannedEnd);
  for (const a of dated) for (const b of dated) {
    if (a.reference === b.reference) continue;
    if (new Date(a.plannedStart!) < new Date(b.plannedEnd!) && new Date(b.plannedStart!) < new Date(a.plannedEnd!)) out.set(a.reference, [...(out.get(a.reference) ?? []), b.reference]);
  }
  return out;
}

/** Changes that are planned or under way in [from, to), with their conflicts. Submitted ones are included as tentative. */
export async function changeCalendar(db: Pick<PrismaClient, "changeRequest">, actor: Actor, from: Date, to: Date) {
  viewer(actor);
  const rows = await db.changeRequest.findMany({
    where: { archivedAt: null, status: { in: ["submitted", "approved", "scheduled", "implementing"] }, plannedStart: { lt: to }, plannedEnd: { gt: from } },
    orderBy: [{ plannedStart: "asc" }], take: 300, select: sel,
  });
  const items = rows.map(summary);
  const conflicts = findConflicts(items);
  return items.map((i) => ({ ...i, tentative: i.status === "submitted", conflictsWith: conflicts.get(i.reference) ?? [] }));
}

export async function getChange(db: Pick<PrismaClient, "changeRequest" | "ticket" | "auditLog">, actor: Actor, reference: string, opts: { policy?: PolicyOptions } = {}) {
  viewer(actor);
  const c = await db.changeRequest.findFirst({
    where: { reference: reference.toUpperCase(), archivedAt: null },
    include: { requestedBy: { select: { displayName: true } }, owner: { select: { id: true, displayName: true } }, group: { select: { id: true, name: true } }, approvals: { include: { approver: { select: { displayName: true } } }, orderBy: { createdAt: "asc" } }, tickets: { select: { ticketId: true } } },
  });
  if (!c) throw new NotFoundError();
  // only the linked tickets this person may see
  const linked = c.tickets.length ? await db.ticket.findMany({ where: { AND: [visibleTicketsWhere(actor, opts.policy), { id: { in: c.tickets.map((t) => t.ticketId) } }] }, select: { reference: true, subject: true, status: true } }) : [];
  const history = await db.auditLog.findMany({ where: { entityType: "change", entityId: c.id }, orderBy: { id: "asc" }, take: 100, select: { action: true, occurredAt: true, actorEmployeeId: true, changes: true } });
  const ownerish = isOwnerish(actor, c);
  const mine = c.approvals.find((a) => a.approverEmployeeId === actor.employeeId && a.state === "pending");
  const moves = ownerish ? MOVES[c.status].filter((to) => to !== "implementing" || c.status === "scheduled" || c.type === "emergency") : [];
  return {
    id: c.id, reference: c.reference, type: c.type as ChangeType, status: c.status as ChangeStatus, version: c.version, risk: c.risk, impact: c.impact, title: c.title, description: c.description,
    implementationPlan: c.implementationPlan, backoutPlan: c.backoutPlan, testPlan: c.testPlan,
    plannedStart: c.plannedStart?.toISOString() ?? null, plannedEnd: c.plannedEnd?.toISOString() ?? null, actualStart: c.actualStart?.toISOString() ?? null, actualEnd: c.actualEnd?.toISOString() ?? null,
    requestedBy: c.requestedBy.displayName, owner: c.owner, group: c.group, createdAt: c.createdAt.toISOString(),
    approvals: c.approvals.map((a) => ({ approver: a.approver.displayName, state: a.state, comment: a.comment, decidedAt: a.decidedAt?.toISOString() ?? null })),
    tickets: linked,
    history: history.map((h) => ({ action: h.action, at: h.occurredAt.toISOString(), changes: h.changes })),
    actions: { canEdit: ownerish && c.status === "draft", moves, myPendingApprovalId: mine?.id ?? null, canLink: can(actor.role, "change.create") && !TERMINAL.includes(c.status as ChangeStatus) },
  };
}

// ---------- writing ----------

async function nextReference(tx: Tx): Promise<{ number: bigint; reference: string }> {
  const r = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval(pg_get_serial_sequence('"ChangeRequest"', 'number')) AS n`;
  const number = BigInt(r[0].n);
  return { number, reference: pad(number) };
}

async function checkRefs(tx: Tx, input: { ownerEmployeeId?: string | null; assignmentGroupId?: string | null }) {
  if (input.ownerEmployeeId) {
    const o = await tx.userAccount.findFirst({ where: { employeeId: input.ownerEmployeeId, status: "active" }, select: { role: true } });
    if (!o || !atLeast(o.role, "agent")) throw new UnprocessableError("OWNER_INVALID", "The owner must be an active agent, manager or admin.");
  }
  if (input.assignmentGroupId && !(await tx.assignmentGroup.findFirst({ where: { id: input.assignmentGroupId, active: true }, select: { id: true } }))) throw new UnprocessableError("GROUP_INVALID", "That group is not available.");
}

function windowOk(start: Date | null | undefined, end: Date | null | undefined) {
  if (start && end && end <= start) throw new UnprocessableError("WINDOW_INVALID", "The planned end must be after the planned start.");
}

export async function createChange(deps: Deps, actor: Actor, input: z.infer<typeof ChangeCreate>, requestId?: string): Promise<{ id: string; reference: string }> {
  creator(actor);
  windowOk(input.plannedStart, input.plannedEnd);
  return deps.db.$transaction(async (tx) => {
    await checkRefs(tx, input);
    const { number, reference } = await nextReference(tx);
    const c = await tx.changeRequest.create({ data: { number, reference, type: input.type, risk: input.risk, impact: input.impact, title: input.title, description: input.description, implementationPlan: input.implementationPlan ?? null, backoutPlan: input.backoutPlan ?? null, testPlan: input.testPlan ?? null, plannedStart: input.plannedStart ?? null, plannedEnd: input.plannedEnd ?? null, requestedById: actor.employeeId, ownerEmployeeId: input.ownerEmployeeId ?? actor.employeeId, assignmentGroupId: input.assignmentGroupId ?? null } });
    await (deps.audit ?? writeAudit)(tx, { action: "change.create", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "change", entityId: c.id, requestId, changes: { reference, type: c.type, title: c.title } });
    return { id: c.id, reference };
  });
}

async function loadForWrite(tx: Tx, actor: Actor, reference: string, version: number) {
  creator(actor);
  const c = await tx.changeRequest.findFirst({ where: { reference: reference.toUpperCase(), archivedAt: null } });
  if (!c) throw new NotFoundError();
  if (!isOwnerish(actor, c)) throw new NotFoundError(); // not theirs to change: indistinguishable from missing
  if (c.version !== version) throw new StaleVersionError("This change was modified by someone else. Reload it and try again.");
  return c;
}
async function bump(tx: Tx, id: string, version: number, data: Prisma.ChangeRequestUncheckedUpdateManyInput) {
  const r = await tx.changeRequest.updateMany({ where: { id, version }, data: { ...data, version: { increment: 1 } } });
  if (r.count !== 1) throw new StaleVersionError("This change was modified by someone else. Reload it and try again.");
}

export async function updateChange(deps: Deps, actor: Actor, reference: string, input: z.infer<typeof ChangeUpdate>, requestId?: string) {
  const { version, ...patch } = input;
  if (Object.keys(patch).length === 0) throw new ValidationError("Nothing to change.");
  return deps.db.$transaction(async (tx) => {
    const c = await loadForWrite(tx, actor, reference, version);
    if (c.status !== "draft") throw new ConflictError("Only a draft can be edited. Withdraw it first.", { code: "CHANGE_NOT_DRAFT" });
    windowOk(patch.plannedStart !== undefined ? patch.plannedStart : c.plannedStart, patch.plannedEnd !== undefined ? patch.plannedEnd : c.plannedEnd);
    await checkRefs(tx, patch);
    const changed = Object.keys(patch).filter((k) => JSON.stringify((c as Record<string, unknown>)[k]) !== JSON.stringify((patch as Record<string, unknown>)[k]));
    if (changed.length === 0) throw new ValidationError("Nothing to change.");
    await bump(tx, c.id, version, patch as Prisma.ChangeRequestUncheckedUpdateManyInput);
    await (deps.audit ?? writeAudit)(tx, { action: "change.update", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "change", entityId: c.id, requestId, changes: { fields: [null, changed] } });
    return { reference: c.reference, version: version + 1 };
  });
}

function missingForSubmit(c: { type: string; implementationPlan: string | null; backoutPlan: string | null; plannedStart: Date | null; plannedEnd: Date | null }): string[] {
  const missing: string[] = [];
  if (c.type !== "standard") { if (!c.implementationPlan?.trim()) missing.push("implementation plan"); if (!c.backoutPlan?.trim()) missing.push("back-out plan"); }
  if (c.type === "normal" && (!c.plannedStart || !c.plannedEnd)) missing.push("planned start and end");
  return missing;
}

export async function transitionChange(deps: Deps, actor: Actor, reference: string, input: z.infer<typeof ChangeTransition>, requestId?: string) {
  const now = (deps.clock ?? systemClock).now();
  const audit = deps.audit ?? writeAudit;
  return deps.db.$transaction(async (tx) => {
    const c = await loadForWrite(tx, actor, reference, input.version);
    const from = c.status as ChangeStatus;
    const to = input.to as ChangeStatus;
    if (!MOVES[from]?.includes(to) || (to === "implementing" && from === "approved" && c.type !== "emergency")) {
      throw new UnprocessableError("CHANGE_TRANSITION", `A change that is ${from} cannot become ${to}.`);
    }
    const data: Prisma.ChangeRequestUncheckedUpdateManyInput = { status: to };
    const jobs: { kind: string; dedupeKey: string; payload: object }[] = [];

    if (to === "submitted") {
      const missing = missingForSubmit(c);
      if (missing.length) throw new UnprocessableError("CHANGE_INCOMPLETE", `Before submitting, add: ${missing.join(", ")}.`, { missing });
      if (c.type === "standard") {
        data.status = "approved"; // standard changes are pre-approved
      } else {
        const cab = (await getCab(tx)).filter((id) => id !== c.requestedById);
        const eligible = await tx.userAccount.findMany({ where: { employeeId: { in: cab }, status: "active" }, select: { employeeId: true } });
        if (eligible.length === 0) throw new UnprocessableError("NO_CAB", "No CAB members are configured (an administrator sets them), or none can vote on your own change.");
        await tx.changeApproval.deleteMany({ where: { changeId: c.id } }); // a resubmission starts a fresh vote
        await tx.changeApproval.createMany({ data: eligible.map((e) => ({ changeId: c.id, approverEmployeeId: e.employeeId })) });
        jobs.push({ kind: "notify.change_submitted", dedupeKey: `${c.id}:v${c.version}:submitted`, payload: { changeId: c.id } });
      }
    }
    if (to === "draft" || to === "cancelled") await tx.changeApproval.updateMany({ where: { changeId: c.id, state: "pending" }, data: { state: "cancelled", decidedAt: now } });
    if (to === "scheduled" && !(c.plannedStart && c.plannedEnd)) throw new UnprocessableError("CHANGE_INCOMPLETE", "Set the planned start and end before scheduling.", { missing: ["planned start and end"] });
    if (to === "implementing") data.actualStart = now;
    if (to === "completed" || to === "failed") data.actualEnd = now;

    await bump(tx, c.id, input.version, data);
    await audit(tx, { action: "change.status", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "change", entityId: c.id, requestId, changes: { status: [from, data.status], ...(input.note ? { note: [null, input.note.slice(0, 200)] } : {}) } });
    if (jobs.length) await enqueueJobs(tx, jobs);
    return { reference: c.reference, status: data.status as ChangeStatus, version: input.version + 1 };
  });
}

/** One CAB member's vote. Only a member with a pending vote can cast it; everybody else gets the 404 of a change that does not exist. */
export async function decideChange(deps: Deps, actor: Actor, reference: string, input: z.infer<typeof ChangeDecision>, requestId?: string) {
  viewer(actor);
  const now = (deps.clock ?? systemClock).now();
  const audit = deps.audit ?? writeAudit;
  return deps.db.$transaction(async (tx) => {
    const c = await tx.changeRequest.findFirst({ where: { reference: reference.toUpperCase(), archivedAt: null } });
    const mine = c ? await tx.changeApproval.findUnique({ where: { changeId_approverEmployeeId: { changeId: c.id, approverEmployeeId: actor.employeeId } } }) : null;
    if (!c || !mine) throw new NotFoundError();
    if (c.status !== "submitted" || mine.state !== "pending") throw new AppError(409, "VOTE_CLOSED", "This vote is already closed.");
    const claimed = await tx.changeApproval.updateMany({ where: { id: mine.id, state: "pending" }, data: { state: input.decision, comment: input.comment ?? null, decidedAt: now } });
    if (claimed.count !== 1) throw new AppError(409, "VOTE_CLOSED", "This vote is already closed.");

    const all = await tx.changeApproval.findMany({ where: { changeId: c.id, state: { not: "cancelled" } }, select: { state: true } });
    const n = all.length, yes = all.filter((a) => a.state === "approved").length, no = all.filter((a) => a.state === "rejected").length;
    let outcome: "approved" | "rejected" | null = null;
    if (c.type === "emergency") { if (yes >= 1) outcome = "approved"; else if (no === n) outcome = "rejected"; }
    else if (yes * 2 > n) outcome = "approved";
    else if (no * 2 >= n) outcome = "rejected";

    await audit(tx, { action: "change.vote", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "change", entityId: c.id, requestId, changes: { vote: [null, input.decision], tally: { yes, no, of: n } } });
    if (outcome) {
      await bump(tx, c.id, c.version, { status: outcome });
      await tx.changeApproval.updateMany({ where: { changeId: c.id, state: "pending" }, data: { state: "cancelled", decidedAt: now } }); // the vote is settled
      await audit(tx, { action: "change.status", actorType: "system", entityType: "change", entityId: c.id, requestId, changes: { status: ["submitted", outcome], via: "cab" } });
      await enqueueJobs(tx, [{ kind: "notify.change_decided", dedupeKey: `${c.id}:v${c.version}:decided`, payload: { changeId: c.id } }]);
    }
    return { reference: c.reference, vote: input.decision, outcome, tally: { yes, no, of: n } };
  });
}

// ---------- linking tickets ----------

export async function linkTicket(deps: Deps, actor: Actor, reference: string, ticketReference: string, opts: { policy?: PolicyOptions; requestId?: string } = {}) {
  creator(actor);
  return deps.db.$transaction(async (tx) => {
    const c = await tx.changeRequest.findFirst({ where: { reference: reference.toUpperCase(), archivedAt: null } });
    if (!c) throw new NotFoundError();
    if (TERMINAL.includes(c.status as ChangeStatus)) throw new ConflictError("A closed or cancelled change cannot be linked to tickets.");
    const t = await tx.ticket.findFirst({ where: { AND: [visibleTicketsWhere(actor, opts.policy), { reference: ticketReference.toUpperCase() }] }, select: { id: true } });
    if (!t) throw new NotFoundError(); // a ticket the actor cannot see is "not found", as everywhere else
    await tx.changeTicketLink.upsert({ where: { changeId_ticketId: { changeId: c.id, ticketId: t.id } }, create: { changeId: c.id, ticketId: t.id }, update: {} });
    await (deps.audit ?? writeAudit)(tx, { action: "change.link_ticket", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "change", entityId: c.id, ticketId: t.id, requestId: opts.requestId, changes: { ticket: ticketReference.toUpperCase() } });
    return { linked: true };
  });
}

export async function unlinkTicket(deps: Deps, actor: Actor, reference: string, ticketReference: string, opts: { policy?: PolicyOptions; requestId?: string } = {}) {
  creator(actor);
  return deps.db.$transaction(async (tx) => {
    const c = await tx.changeRequest.findFirst({ where: { reference: reference.toUpperCase(), archivedAt: null } });
    const t = await tx.ticket.findFirst({ where: { AND: [visibleTicketsWhere(actor, opts.policy), { reference: ticketReference.toUpperCase() }] }, select: { id: true } });
    if (!c || !t) throw new NotFoundError();
    const r = await tx.changeTicketLink.deleteMany({ where: { changeId: c.id, ticketId: t.id } });
    if (r.count === 0) throw new NotFoundError();
    await (deps.audit ?? writeAudit)(tx, { action: "change.unlink_ticket", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "change", entityId: c.id, ticketId: t.id, requestId: opts.requestId, changes: { ticket: ticketReference.toUpperCase() } });
    return { linked: false };
  });
}

/** The first day of the calendar page: `?from=YYYY-MM-DD` when valid, otherwise the start of today (UTC). */
export function calendarStart(param: string | undefined, now: Date): Date {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (!param || !/^\d{4}-\d{2}-\d{2}$/.test(param)) return today;
  const d = new Date(`${param}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== param ? today : d;
}
