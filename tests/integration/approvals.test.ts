import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ApprovalDecision, countMyPending, decideApproval, listMyApprovals } from "@/modules/approvals/service";
import { updateCategory, CategoryUpdate } from "@/modules/admin/categories";
import type { ClaimedJob } from "@/modules/jobs/runner";
import { buildNotificationHandlers } from "@/modules/notifications/dispatcher";
import { changeStatus, StatusChange } from "@/modules/tickets/changeStatus";
import { createTicket, type CreateTicketCommand } from "@/modules/tickets/createTicket";
import { getTicketDetail } from "@/modules/tickets/detail";
import { fixedClock } from "@/platform/clock";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });
const fail = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { status?: number; code?: string; message: string }; } throw new Error("expected a rejection"); };

const T0 = new Date("2026-03-04T09:00:00Z"); // a Wednesday
const approvalsOn = { enabled: true };
const cmd = (categoryId: string | undefined, over: Partial<CreateTicketCommand> = {}): CreateTicketCommand => ({ type: "service_request", categoryId, subject: "New laptop for design", description: "Please order one.", attachmentIds: [], requester: { kind: "self" }, channel: "portal", ...over });

let sceneNo = 0;
async function scene(opts: { managerOver?: Record<string, unknown>; noManager?: boolean } = {}) {
  const group = await W.group(`Desk ${++sceneNo}`);
  const manager = await W.actor("employee", [], { displayName: "Maya Manager", mail: "maya@example.test", ...opts.managerOver });
  const requester = await W.actor("employee", [], { displayName: "Rita", ...(opts.noManager ? {} : { managerId: manager.employeeId }) });
  const category = await prisma.category.create({ data: { name: "Hardware request", requiresApproval: true, defaultGroupId: group.id } });
  return { group, manager, requester, category };
}
const make = async (s: Awaited<ReturnType<typeof scene>>, enabled = true, over: Partial<CreateTicketCommand> = {}) =>
  (await createTicket({ db: prisma, clock: fixedClock(T0), approvals: { enabled } }, s.requester, cmd(s.category.id, over))).ticket;
const row = (id: string) => prisma.ticket.findUniqueOrThrow({ where: { id } });
const jobKinds = async () => (await prisma.job.findMany({ select: { kind: true } })).map((j) => j.kind).sort();

describe("creating a ticket that needs approval", () => {
  it("puts it on hold for the requester's manager with the clock stopped, and does not tell the group yet", async () => {
    const s = await scene();
    const t = await make(s);
    expect(t.status).toBe("on_hold");
    const r = await row(t.id);
    expect(r).toMatchObject({ status: "on_hold", holdReason: "awaiting_approval" });
    expect(r.slaPausedAt?.toISOString()).toBe(T0.toISOString());
    const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
    expect(a).toMatchObject({ approverEmployeeId: s.manager.employeeId, state: "pending", step: 1, requestedById: s.requester.employeeId });
    expect((await prisma.ticketEvent.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: "asc" } })).map((e) => e.type)).toEqual(expect.arrayContaining(["created", "status_changed", "approval_requested"]));
    expect(await prisma.auditLog.count({ where: { action: "approval.request", ticketId: t.id } })).toBe(1);
    expect(await jobKinds()).toEqual(["notify.approval_requested", "notify.ticket_created"]); // no notify.ticket_assigned
  });

  it("is a normal ticket when approvals are off, or the category does not need one", async () => {
    const s = await scene();
    const off = await make(s, false);
    expect((await row(off.id)).status).toBe("new");
    const plain = await prisma.category.create({ data: { name: "Question" } });
    const t = (await createTicket({ db: prisma, clock: fixedClock(T0), approvals: approvalsOn }, s.requester, cmd(plain.id))).ticket;
    expect((await row(t.id)).status).toBe("new");
    expect(await prisma.approval.count()).toBe(0);
    const none = (await createTicket({ db: prisma, approvals: approvalsOn }, s.requester, cmd(undefined))).ticket;
    expect((await row(none.id)).status).toBe("new");
    expect(await jobKinds()).toContain("notify.ticket_assigned");
  });

  it.each([
    ["the requester has no manager on record", { noManager: true }, "no_manager"],
    ["the manager's account is disabled in the directory", { managerOver: { accountEnabled: false } }, "manager_unavailable"],
    ["the manager was removed from the directory", { managerOver: { directoryDeletedAt: new Date() } }, "manager_unavailable"],
    ["the manager is not an eligible employee", { managerOver: { isEligible: false } }, "manager_unavailable"],
  ])("never traps a request: %s -> it proceeds and the event says why", async (_n, opts, reason) => {
    const s = await scene(opts);
    const t = await make(s);
    expect((await row(t.id)).status).toBe("new");
    expect(await prisma.approval.count()).toBe(0);
    const e = await prisma.ticketEvent.findFirstOrThrow({ where: { ticketId: t.id, type: "approval_skipped" } });
    expect(e.data).toEqual({ reason });
    expect(await prisma.auditLog.count({ where: { action: "approval.skipped" } })).toBe(1);
    expect(await jobKinds()).toContain("notify.ticket_assigned");
  });

  it("a manager who is their own manager does not approve themself", async () => {
    const s = await scene();
    await prisma.employee.update({ where: { id: s.requester.employeeId }, data: { managerId: s.requester.employeeId } });
    const t = await make(s);
    expect((await row(t.id)).status).toBe("new");
    expect((await prisma.ticketEvent.findFirstOrThrow({ where: { ticketId: t.id, type: "approval_skipped" } })).data).toEqual({ reason: "self" });
  });

  it("when an agent logs it for someone, the approver is still the REQUESTER's manager", async () => {
    const s = await scene();
    const agent = await W.actor("agent", [s.group]);
    const t = (await createTicket({ db: prisma, approvals: approvalsOn }, agent, cmd(s.category.id, { requester: { kind: "employee", employeeId: s.requester.employeeId }, channel: "phone" }))).ticket;
    const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
    expect(a).toMatchObject({ approverEmployeeId: s.manager.employeeId, requestedById: agent.employeeId });
  });
});

describe("deciding", () => {
  it("approve: the ticket continues, the clock resumes with the waiting time credited, and the group is told", async () => {
    const s = await scene();
    const t = await make(s);
    const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
    const before = await row(t.id);
    expect(before.slaPausedMinutes).toBe(0);
    const r = await decideApproval({ db: prisma, clock: fixedClock(new Date("2026-03-04T11:00:00Z")) }, s.manager, a.id, { decision: "approved", comment: "Budget ok" });
    expect(r).toMatchObject({ state: "approved", ticketStatus: "new", ticketReference: t.reference });
    const after = await row(t.id);
    expect(after).toMatchObject({ status: "new", holdReason: null, slaPausedAt: null });
    expect(after.version).toBe(before.version + 1);
    expect(after.slaPausedMinutes).toBeGreaterThan(0); // two hours of waiting were not the service desk's time
    expect(await prisma.approval.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ state: "approved", comment: "Budget ok" });
    expect(await jobKinds()).toEqual(expect.arrayContaining(["notify.approval_decided", "notify.ticket_assigned"]));
    expect(await prisma.auditLog.count({ where: { action: "approval.decide", ticketId: t.id } })).toBe(1);
    expect(JSON.stringify((await prisma.auditLog.findMany({ where: { action: "approval.decide" } })).map((x) => x.changes))).not.toContain("Budget ok");
  });

  it("approve keeps an existing assignee: the ticket continues as 'assigned'", async () => {
    const s = await scene();
    const agent = await W.actor("agent", [s.group]);
    const t = await make(s, true, { assignmentGroupId: undefined });
    await prisma.ticket.update({ where: { id: t.id }, data: { assigneeEmployeeId: agent.employeeId } });
    const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
    expect((await decideApproval({ db: prisma }, s.manager, a.id, { decision: "approved" })).ticketStatus).toBe("assigned");
  });

  it("reject: needs a reason; the ticket is cancelled and the requester can read why", async () => {
    const s = await scene();
    const t = await make(s);
    const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
    expect(ApprovalDecision.safeParse({ decision: "rejected" }).success).toBe(false);
    expect(ApprovalDecision.safeParse({ decision: "rejected", comment: "no" }).success).toBe(false);
    expect(ApprovalDecision.safeParse({ decision: "approved" }).success).toBe(true);
    expect(ApprovalDecision.safeParse({ decision: "approved", state: "x" }).success).toBe(false);
    expect(ApprovalDecision.safeParse({ decision: "maybe" }).success).toBe(false);
    await decideApproval({ db: prisma }, s.manager, a.id, { decision: "rejected", comment: "Use the pool laptop" });
    expect(await row(t.id)).toMatchObject({ status: "cancelled", holdReason: null, slaPausedAt: null });
    const d = await getTicketDetail(prisma, s.requester, t.reference);
    expect(d?.approval).toMatchObject({ state: "rejected", approverName: "Maya Manager", comment: "Use the pool laptop" });
  });

  it("only the named approver can decide; everyone else gets the same 404 as for an approval that does not exist", async () => {
    const s = await scene();
    const t = await make(s);
    const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
    const agent = await W.actor("agent", [s.group]), admin = await W.actor("admin"), other = await W.actor("employee");
    const ghost = await fail(decideApproval({ db: prisma }, s.manager, "00000000-0000-0000-0000-000000000000", { decision: "approved" }));
    for (const who of [s.requester, agent, admin, other]) {
      const e = await fail(decideApproval({ db: prisma }, who, a.id, { decision: "approved" }));
      expect([e.status, e.code, e.message], who.role).toEqual([ghost.status, ghost.code, ghost.message]);
    }
    for (const bad of ["1", "../x", "'; --"]) expect((await fail(decideApproval({ db: prisma }, s.manager, bad, { decision: "approved" }))).status).toBe(404);
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: a.id } })).state).toBe("pending");
    expect((await row(t.id)).status).toBe("on_hold");
  });

  it("a second decision is a 409, and two simultaneous opposite decisions produce exactly one winner", async () => {
    const s = await scene();
    const t1 = await make(s), t2 = await make(s);
    const [a1, a2] = await Promise.all([t1, t2].map((t) => prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } })));
    await decideApproval({ db: prisma }, s.manager, a1.id, { decision: "approved" });
    expect((await fail(decideApproval({ db: prisma }, s.manager, a1.id, { decision: "rejected", comment: "changed my mind" }))).code).toBe("APPROVAL_CLOSED");
    expect((await row(t1.id)).status).toBe("new");
    const results = await Promise.allSettled([
      decideApproval({ db: prisma }, s.manager, a2.id, { decision: "approved" }),
      decideApproval({ db: prisma }, s.manager, a2.id, { decision: "rejected", comment: "no thanks" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ status: 409, code: "APPROVAL_CLOSED" });
    const state = (await prisma.approval.findUniqueOrThrow({ where: { id: a2.id } })).state;
    expect((await row(t2.id)).status).toBe(state === "approved" ? "new" : "cancelled");
    expect(await prisma.job.count({ where: { kind: "notify.approval_decided", dedupeKey: `${a2.id}:decided` } })).toBe(1);
  });
});

describe("while it waits", () => {
  it("nobody can resume, hold or resolve it; agents cannot pick the approval hold reason; only cancelling is offered", async () => {
    const s = await scene();
    const agent = await W.actor("agent", [s.group]);
    const t = await make(s);
    let v = (await row(t.id)).version;
    for (const to of ["in_progress", "resolved", "closed"] as const) {
      const e = await fail(changeStatus({ db: prisma }, agent, t.reference, { version: v, to, ...(to === "resolved" ? { resolutionNotes: "x" } : {}) }));
      expect(e.code === "APPROVAL_PENDING" || e.status === 409, to).toBe(true);
    }
    expect((await fail(changeStatus({ db: prisma }, agent, t.reference, { version: v, to: "in_progress" }))).code).toBe("APPROVAL_PENDING");
    expect(StatusChange.safeParse({ version: 0, to: "on_hold", holdReason: "awaiting_approval" }).success).toBe(false);
    expect((await row(t.id)).status).toBe("on_hold");
    expect((await getTicketDetail(prisma, agent, t.reference))?.actions.statuses).toEqual(["cancelled"]);
    expect((await getTicketDetail(prisma, s.requester, t.reference))?.actions.statuses).toEqual(["cancelled"]);
    v = (await row(t.id)).version;
  });

  it("the requester can withdraw it, which withdraws the approval; an agent cancelling does the same", async () => {
    const s = await scene();
    const agent = await W.actor("agent", [s.group]);
    for (const who of [s.requester, agent]) {
      const t = await make(s);
      await changeStatus({ db: prisma }, who, t.reference, { version: (await row(t.id)).version, to: "cancelled" });
      expect((await row(t.id)).status).toBe("cancelled");
      const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
      expect(a.state).toBe("cancelled");
      expect((await fail(decideApproval({ db: prisma }, s.manager, a.id, { decision: "approved" }))).code).toBe("APPROVAL_CLOSED");
    }
  });

  it("someone else's requester cannot cancel it", async () => {
    const s = await scene();
    const t = await make(s);
    const stranger = await W.actor("employee");
    expect((await fail(changeStatus({ db: prisma }, stranger, t.reference, { version: 0, to: "cancelled" }))).status).toBe(404);
  });
});

describe("seeing approvals", () => {
  it("a person sees only the approvals addressed to them, pending first, with the request text but never anybody else's", async () => {
    const s = await scene();
    const s2 = await scene();
    const t1 = await make(s, true, { description: "x".repeat(2600) }), t2 = await make(s);
    const mine = await prisma.approval.findFirstOrThrow({ where: { ticketId: t1.id } });
    await decideApproval({ db: prisma }, s.manager, (await prisma.approval.findFirstOrThrow({ where: { ticketId: t2.id } })).id, { decision: "approved" });
    await make(s2);
    const list = await listMyApprovals(prisma, s.manager);
    expect(list.map((a) => [a.ticket.reference, a.state])).toEqual([[t1.reference, "pending"], [t2.reference, "approved"]]);
    expect(list[0].id).toBe(mine.id);
    expect(list[0].ticket.description.length).toBeLessThanOrEqual(2001);
    expect((await listMyApprovals(prisma, s.manager, { pendingOnly: true })).length).toBe(1);
    expect(await countMyPending(prisma, s.manager)).toBe(1);
    expect(await listMyApprovals(prisma, s.requester)).toEqual([]);
    expect(await countMyPending(prisma, s2.manager)).toBe(1);
    await prisma.ticket.update({ where: { id: t1.id }, data: { archivedAt: new Date() } });
    expect(await countMyPending(prisma, s.manager)).toBe(0);
  });
});

describe("notifications", () => {
  const handlers = () => buildNotificationHandlers({ db: prisma, mail: () => ({ provider: "noop", send: async () => {} }), appBaseUrl: "https://itsm.example.test" });
  let n = 0;
  const run = async (kind: string, payload: object) => { const j: ClaimedJob = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, kind, payload, attempts: 1, maxAttempts: 8, dedupeKey: `${kind}:${n}` }; await handlers()[kind](j); };

  it("the approver gets an in-app notice and an email job linking to the approvals page; a decided approval sends nothing", async () => {
    const s = await scene();
    const t = await make(s);
    const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
    await run("notify.approval_requested", { ticketId: t.id, approvalId: a.id });
    const notes = await prisma.notification.findMany({ where: { recipientEmployeeId: s.manager.employeeId } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: "approval_requested", link: "/my/approvals" });
    expect(notes[0].title).toContain(t.reference);
    expect(await prisma.job.count({ where: { kind: "notify.email" } })).toBe(1);
    await decideApproval({ db: prisma }, s.manager, a.id, { decision: "approved" });
    await prisma.notification.deleteMany(); await prisma.job.deleteMany({ where: { kind: "notify.email" } });
    await run("notify.approval_requested", { ticketId: t.id, approvalId: a.id });
    expect(await prisma.notification.count()).toBe(0);
  });

  it("the requester hears the outcome, with the reason when it was rejected", async () => {
    const s = await scene();
    for (const [decision, comment, kind] of [["approved", undefined, "approval_approved"], ["rejected", "Use the pool laptop", "approval_rejected"]] as const) {
      const t = await make(s);
      const a = await prisma.approval.findFirstOrThrow({ where: { ticketId: t.id } });
      await decideApproval({ db: prisma }, s.manager, a.id, { decision, comment });
      await run("notify.approval_decided", { ticketId: t.id, approvalId: a.id });
      const note = await prisma.notification.findFirstOrThrow({ where: { recipientEmployeeId: s.requester.employeeId, type: kind } });
      expect(note.link).toBe(`/my/tickets/${t.reference}`);
      if (comment) expect(note.body).toContain("Use the pool laptop");
      expect(note.body).toContain("Maya Manager");
    }
  });
});

describe("administration", () => {
  it("only admins flag a category; the flag defaults to off and is never reset by other edits", async () => {
    const admin = await W.actor("admin");
    const c = await prisma.category.create({ data: { name: "X" } });
    expect(c.requiresApproval).toBe(false);
    await updateCategory({ db: prisma }, admin, c.id, { requiresApproval: true });
    await updateCategory({ db: prisma }, admin, c.id, { sortOrder: 5 });
    expect((await prisma.category.findUniqueOrThrow({ where: { id: c.id } })).requiresApproval).toBe(true);
    expect(CategoryUpdate.safeParse({ requiresApproval: "yes" }).success).toBe(false);
    expect((await fail(updateCategory({ db: prisma }, await W.actor("manager"), c.id, { requiresApproval: false }))).status).toBe(403);
  });
});
