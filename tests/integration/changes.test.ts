import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { calendarStart, ChangeCreate, ChangeUpdate, ChangeDecision, changeCalendar, createChange, decideChange, findConflicts, getChange, linkTicket, listChanges, setCab, transitionChange, unlinkTicket, updateChange, listCab } from "@/modules/changes/service";
import { buildChangeHandlers } from "@/modules/changes/notify";
import type { ClaimedJob } from "@/modules/jobs/runner";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
const deps = { db: prisma };
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });
const fail = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { status?: number; code?: string; message: string; details?: unknown }; } throw new Error("expected a rejection"); };

const D = (s: string) => new Date(`2026-04-${s}:00Z`);
const base = { type: "normal" as const, risk: "medium" as const, impact: "medium" as const, title: "Upgrade the core switch", description: "Replace firmware.", implementationPlan: "Do it at night.", backoutPlan: "Reinstall the old firmware.", plannedStart: D("10T22:00"), plannedEnd: D("11T02:00") };
const row = (ref: string) => prisma.changeRequest.findUniqueOrThrow({ where: { reference: ref } });

async function scene(cabSize = 3) {
  const admin = await W.actor("admin");
  const requester = await W.actor("agent", [], { displayName: "Ravi Requester" });
  const cab = await Promise.all(Array.from({ length: cabSize }, (_, i) => W.actor(i === 0 ? "manager" : "agent", [], { displayName: `Cab ${i + 1}` })));
  await setCab(deps, admin, { employeeIds: cab.map((c) => c.employeeId) });
  return { admin, requester, cab };
}
const draft = async (a: Awaited<ReturnType<typeof W.actor>>, over: Record<string, unknown> = {}) => (await createChange(deps, a, ChangeCreate.parse({ ...base, plannedStart: base.plannedStart.toISOString(), plannedEnd: base.plannedEnd.toISOString(), ...over }))).reference;
const submit = async (a: Awaited<ReturnType<typeof W.actor>>, ref: string) => transitionChange(deps, a, ref, { version: (await row(ref)).version, to: "submitted" });
const move = async (a: Awaited<ReturnType<typeof W.actor>>, ref: string, to: Parameters<typeof transitionChange>[3]["to"]) => transitionChange(deps, a, ref, { version: (await row(ref)).version, to });
const vote = (a: Awaited<ReturnType<typeof W.actor>>, ref: string, decision: "approved" | "rejected", comment?: string) => decideChange(deps, a, ref, { decision, comment });

describe("who can see and raise changes", () => {
  it("employees and submitters never; agents and above can; the owner defaults to the requester; references are CHG + 7 digits", async () => {
    const agent = await W.actor("agent");
    for (const role of ["employee", "submitter"] as const) {
      const a = await W.actor(role);
      expect((await fail(listChanges(prisma, a))).status, role).toBe(403);
      expect((await fail(createChange(deps, a, ChangeCreate.parse({ ...base, plannedStart: undefined, plannedEnd: undefined })))).status, role).toBe(403);
      expect((await fail(changeCalendar(prisma, a, D("01T00:00"), D("30T00:00")))).status, role).toBe(403);
    }
    const ref = await draft(agent);
    expect(ref).toMatch(/^CHG\d{7}$/);
    const c = await row(ref);
    expect(c).toMatchObject({ status: "draft", requestedById: agent.employeeId, ownerEmployeeId: agent.employeeId, version: 0 });
    expect((await fail(getChange(prisma, await W.actor("employee"), ref))).status).toBe(403);
    expect((await fail(getChange(prisma, agent, "CHG9999999"))).status).toBe(404);
  });

  it("validates input: strict, window order, active owner, active group; the database also refuses a backwards window", async () => {
    const agent = await W.actor("agent");
    expect(ChangeCreate.safeParse({ ...base, plannedStart: "x" }).success).toBe(false);
    expect(ChangeCreate.safeParse({ ...base, plannedStart: base.plannedStart.toISOString(), status: "approved" }).success).toBe(false);
    expect(ChangeCreate.safeParse({ ...base, title: "ab", plannedStart: undefined, plannedEnd: undefined }).success).toBe(false);
    expect((await fail(draft(agent, { plannedStart: D("11T02:00").toISOString(), plannedEnd: D("10T22:00").toISOString() }))).code).toBe("WINDOW_INVALID");
    expect((await fail(draft(agent, { ownerEmployeeId: (await W.actor("employee")).employeeId }))).code).toBe("OWNER_INVALID");
    const off = await prisma.assignmentGroup.create({ data: { name: "Old", active: false } });
    expect((await fail(draft(agent, { assignmentGroupId: off.id }))).code).toBe("GROUP_INVALID");
    const ref = await draft(agent);
    await expect(prisma.changeRequest.update({ where: { reference: ref }, data: { plannedStart: D("12T00:00"), plannedEnd: D("11T00:00") } })).rejects.toThrow();
  });
});

describe("editing a draft", () => {
  it("the requester, the owner and managers can; another agent cannot (404); stale versions are 409; only drafts are editable", async () => {
    const owner = await W.actor("agent"), other = await W.actor("agent"), manager = await W.actor("manager");
    const ref = await draft(owner, { ownerEmployeeId: owner.employeeId });
    expect((await fail(updateChange(deps, other, ref, { version: 0, title: "Hijack" }))).status).toBe(404);
    expect(await updateChange(deps, owner, ref, { version: 0, title: "New title" })).toMatchObject({ version: 1 });
    expect((await fail(updateChange(deps, owner, ref, { version: 0, title: "Again" }))).code).toBe("STALE_VERSION");
    expect(await updateChange(deps, manager, ref, { version: 1, risk: "high" })).toMatchObject({ version: 2 });
    expect((await fail(updateChange(deps, owner, ref, { version: 2 }))).status).toBe(400);
    expect((await fail(updateChange(deps, owner, ref, { version: 2, risk: "high" }))).status).toBe(400); // no change
    expect(ChangeUpdate.safeParse({ title: "x" }).success).toBe(false); // version required
    expect((await row(ref)).title).toBe("New title");
  });
});

describe("the CAB", () => {
  it("only admins set it; members must be active agents or above; it can be read back", async () => {
    const admin = await W.actor("admin"), a = await W.actor("agent"), e = await W.actor("employee");
    for (const role of ["employee", "agent", "manager"] as const) expect((await fail(setCab(deps, await W.actor(role), { employeeIds: [a.employeeId] }))).status, role).toBe(403);
    expect((await fail(setCab(deps, admin, { employeeIds: [e.employeeId] }))).code).toBe("CAB_MEMBER_INVALID");
    expect((await fail(setCab(deps, admin, { employeeIds: ["00000000-0000-0000-0000-000000000000"] }))).code).toBe("CAB_MEMBER_INVALID");
    await setCab(deps, admin, { employeeIds: [a.employeeId, a.employeeId] });
    expect((await listCab(prisma, admin)).map((p) => p.id)).toEqual([a.employeeId]);
    expect((await fail(listCab(prisma, a))).status).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: "change.cab_update" } })).toBe(1); // the refused attempts changed nothing and left no trace
  });
});

describe("submitting", () => {
  it("normal and emergency changes need their plans (and a window for normal); standard changes are approved at once", async () => {
    const s = await scene();
    const bare = await draft(s.requester, { implementationPlan: null, backoutPlan: null, plannedStart: null, plannedEnd: null });
    const e = await fail(submit(s.requester, bare));
    expect(e.code).toBe("CHANGE_INCOMPLETE");
    expect(e.details).toEqual({ missing: ["implementation plan", "back-out plan", "planned start and end"] });
    const emergency = await draft(s.requester, { type: "emergency", plannedStart: null, plannedEnd: null });
    expect((await submit(s.requester, emergency)).status).toBe("submitted"); // no window needed for an emergency
    const std = await draft(s.requester, { type: "standard", implementationPlan: null, backoutPlan: null, plannedStart: null, plannedEnd: null });
    expect(await submit(s.requester, std)).toMatchObject({ status: "approved" });
    expect(await prisma.changeApproval.count({ where: { change: { reference: std } } })).toBe(0);
  });

  it("asks every CAB member except the requester; no CAB (or only the requester) is a clear 422", async () => {
    const s = await scene(3);
    const ref = await draft(s.cab[1]); // a CAB member raising their own change
    await submit(s.cab[1], ref);
    const voters = (await prisma.changeApproval.findMany({ where: { change: { reference: ref } } })).map((a) => a.approverEmployeeId).sort();
    expect(voters).toEqual([s.cab[0].employeeId, s.cab[2].employeeId].sort());
    await prisma.companySetting.deleteMany({ where: { key: "change.cabEmployeeIds" } });
    expect((await fail(submit(s.requester, await draft(s.requester)))).code).toBe("NO_CAB");
    await setCab(deps, s.admin, { employeeIds: [s.requester.employeeId] });
    expect((await fail(submit(s.requester, await draft(s.requester)))).code).toBe("NO_CAB");
  });

  it("queues one notification job; withdrawing cancels the vote and a resubmission starts a fresh one", async () => {
    const s = await scene();
    const ref = await draft(s.requester);
    await submit(s.requester, ref);
    expect(await prisma.job.count({ where: { kind: "notify.change_submitted" } })).toBe(1);
    await vote(s.cab[0], ref, "approved");
    await move(s.requester, ref, "draft");
    expect(await prisma.changeApproval.count({ where: { change: { reference: ref }, state: "cancelled" } })).toBe(2);
    expect((await fail(vote(s.cab[1], ref, "approved"))).code).toBe("VOTE_CLOSED");
    await submit(s.requester, ref);
    const rows = await prisma.changeApproval.findMany({ where: { change: { reference: ref } } });
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.state === "pending")).toBe(true);
  });
});

describe("voting", () => {
  it("normal: more than half must approve, half or more rejecting settles it; settling cancels the open votes and notifies once", async () => {
    const s = await scene(3);
    const a = await draft(s.requester);
    await submit(s.requester, a);
    expect(await vote(s.cab[0], a, "approved")).toMatchObject({ outcome: null, tally: { yes: 1, no: 0, of: 3 } });
    expect((await row(a)).status).toBe("submitted");
    expect(await vote(s.cab[1], a, "approved")).toMatchObject({ outcome: "approved" });
    expect((await row(a)).status).toBe("approved");
    expect((await prisma.changeApproval.findFirstOrThrow({ where: { change: { reference: a }, approverEmployeeId: s.cab[2].employeeId } })).state).toBe("cancelled");
    expect((await fail(vote(s.cab[2], a, "approved"))).code).toBe("VOTE_CLOSED");
    expect(await prisma.job.count({ where: { kind: "notify.change_decided" } })).toBe(1);

    const b = await draft(s.requester);
    await submit(s.requester, b);
    await vote(s.cab[0], b, "rejected", "Too risky this week");
    expect((await row(b)).status).toBe("submitted"); // one of three is not half
    expect(await vote(s.cab[1], b, "rejected", "Agree")).toMatchObject({ outcome: "rejected" });
    expect((await row(b)).status).toBe("rejected");
  });

  it("a CAB of two: a single rejection settles it (half rejects)", async () => {
    const s = await scene(2);
    const ref = await draft(s.requester);
    await submit(s.requester, ref);
    expect(await vote(s.cab[0], ref, "rejected", "Not now")).toMatchObject({ outcome: "rejected" });
  });

  it("emergency: the first approval is enough; it is rejected only when everybody rejects", async () => {
    const s = await scene(3);
    const a = await draft(s.requester, { type: "emergency" });
    await submit(s.requester, a);
    expect(await vote(s.cab[2], a, "approved")).toMatchObject({ outcome: "approved" });
    const b = await draft(s.requester, { type: "emergency" });
    await submit(s.requester, b);
    await vote(s.cab[0], b, "rejected", "No reason to rush");
    await vote(s.cab[1], b, "rejected", "Agree no");
    expect((await row(b)).status).toBe("submitted");
    expect(await vote(s.cab[2], b, "rejected", "Also no")).toMatchObject({ outcome: "rejected" });
  });

  it("only a CAB member with an open vote can vote; everyone else gets the 404 of a change that does not exist; a reason is needed to reject", async () => {
    const s = await scene(3);
    const ref = await draft(s.requester);
    await submit(s.requester, ref);
    const ghost = await fail(vote(s.cab[0], "CHG9999999", "approved"));
    for (const who of [s.requester, s.admin, await W.actor("agent"), await W.actor("manager")]) {
      const e = await fail(vote(who, ref, "approved"));
      expect([e.status, e.code, e.message], who.role).toEqual([ghost.status, ghost.code, ghost.message]);
    }
    expect((await fail(decideChange(deps, await W.actor("employee"), ref, { decision: "approved" }))).status).toBe(403);
    await vote(s.cab[0], ref, "approved");
    expect((await fail(vote(s.cab[0], ref, "rejected", "changed my mind"))).code).toBe("VOTE_CLOSED");
    expect(ChangeDecision.safeParse({ decision: "rejected" }).success).toBe(false);
    expect(ChangeDecision.safeParse({ decision: "rejected", comment: "no" }).success).toBe(false);
    expect(ChangeDecision.safeParse({ decision: "approved", extra: 1 }).success).toBe(false);
  });

  it("two simultaneous votes from the same member count once", async () => {
    const s = await scene(3);
    const ref = await draft(s.requester);
    await submit(s.requester, ref);
    const r = await Promise.allSettled([vote(s.cab[0], ref, "approved"), vote(s.cab[0], ref, "rejected", "Both at once")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.changeApproval.count({ where: { change: { reference: ref }, state: { in: ["approved", "rejected"] } } })).toBe(1);
  });
});

describe("the lifecycle after approval", () => {
  it("approved > scheduled > implementing > completed > closed, with actual times recorded and every step audited", async () => {
    const s = await scene(3);
    const ref = await draft(s.requester);
    await submit(s.requester, ref);
    await vote(s.cab[0], ref, "approved"); await vote(s.cab[1], ref, "approved");
    expect((await fail(move(s.requester, ref, "implementing"))).code).toBe("CHANGE_TRANSITION"); // normal changes are scheduled first
    expect(await move(s.requester, ref, "scheduled")).toMatchObject({ status: "scheduled" });
    await move(s.requester, ref, "implementing");
    const c1 = await row(ref);
    expect(c1.actualStart).not.toBeNull();
    await move(s.requester, ref, "completed");
    expect((await row(ref)).actualEnd).not.toBeNull();
    await move(s.requester, ref, "closed");
    expect((await fail(move(s.requester, ref, "cancelled"))).code).toBe("CHANGE_TRANSITION");
    const d = await getChange(prisma, s.requester, ref);
    expect(d.history.map((h) => h.action)).toEqual(expect.arrayContaining(["change.create", "change.status", "change.vote"]));
    expect(d.actions.moves).toEqual([]);
  });

  it("an emergency change can start straight after approval; a failed change can be closed; a rejected one can be reworked", async () => {
    const s = await scene(3);
    const e = await draft(s.requester, { type: "emergency" });
    await submit(s.requester, e); await vote(s.cab[0], e, "approved");
    await move(s.requester, e, "implementing");
    expect(await move(s.requester, e, "failed")).toMatchObject({ status: "failed" });
    await move(s.requester, e, "closed");
    const n = await draft(s.requester);
    await submit(s.requester, n); await vote(s.cab[0], n, "rejected", "Needs a better plan"); await vote(s.cab[1], n, "rejected", "Agree");
    await move(s.requester, n, "draft");
    expect((await row(n)).status).toBe("draft");
  });

  it("scheduling needs a window; cancelling works until it starts; only the requester, owner or a manager can move it", async () => {
    const s = await scene(3);
    const ref = await draft(s.requester, { type: "standard", plannedStart: null, plannedEnd: null, implementationPlan: null, backoutPlan: null });
    await submit(s.requester, ref);
    expect((await fail(move(s.requester, ref, "scheduled"))).code).toBe("CHANGE_INCOMPLETE");
    expect((await fail(move(await W.actor("agent"), ref, "cancelled"))).status).toBe(404);
    expect(await move(await W.actor("manager"), ref, "cancelled")).toMatchObject({ status: "cancelled" });
    const started = await draft(s.requester, { type: "emergency" });
    await submit(s.requester, started); await vote(s.cab[0], started, "approved"); await move(s.requester, started, "implementing");
    expect((await fail(move(s.requester, started, "cancelled"))).code).toBe("CHANGE_TRANSITION");
    expect((await fail(transitionChange(deps, s.requester, started, { version: 0, to: "completed" }))).code).toBe("STALE_VERSION");
  });
});

describe("calendar", () => {
  it("lists planned and in-flight changes in the window, flags overlaps (not touching ends), marks submitted ones tentative", async () => {
    const s = await scene(3);
    const mk = async (start: string, end: string, type: "standard" | "normal" = "standard") => { const r = await draft(s.requester, { type, plannedStart: D(start).toISOString(), plannedEnd: D(end).toISOString() }); await submit(s.requester, r); return r; };
    const a = await mk("10T22:00", "11T02:00");
    const b = await mk("11T01:00", "11T05:00");
    const touching = await mk("11T05:00", "11T06:00");
    const tentative = await mk("20T00:00", "20T01:00", "normal");
    const outside = await mk("28T00:00", "28T01:00");
    await draft(s.requester, { plannedStart: D("12T00:00").toISOString(), plannedEnd: D("12T01:00").toISOString() }); // still a draft: not on the calendar
    const cal = await changeCalendar(prisma, s.requester, D("01T00:00"), D("25T00:00"));
    expect(cal.map((c) => c.reference).sort()).toEqual([a, b, touching, tentative].sort());
    expect(cal.find((c) => c.reference === a)?.conflictsWith).toEqual([b]);
    expect(cal.find((c) => c.reference === b)?.conflictsWith).toEqual([a]);
    expect(cal.find((c) => c.reference === touching)?.conflictsWith).toEqual([]);
    expect(cal.find((c) => c.reference === tentative)?.tentative).toBe(true);
    expect(cal.find((c) => c.reference === outside)).toBeUndefined();
  });
  it("findConflicts is pure: items without a window never conflict", () => {
    const m = findConflicts([
      { reference: "A", plannedStart: "2026-04-01T10:00:00Z", plannedEnd: "2026-04-01T12:00:00Z" },
      { reference: "B", plannedStart: "2026-04-01T11:00:00Z", plannedEnd: "2026-04-01T13:00:00Z" },
      { reference: "C", plannedStart: null, plannedEnd: null },
    ]);
    expect([...m.entries()]).toEqual([["A", ["B"]], ["B", ["A"]]]);
  });
});

describe("linking tickets", () => {
  it("an agent links tickets they can see; unseen ones are 'not found'; links are idempotent; closed changes refuse; the detail lists only tickets the viewer may see", async () => {
    const s = await scene(3);
    const g1 = await W.group("Network"), g2 = await W.group("Desk");
    const agent = await W.actor("agent", [g1]);
    const outsider = await W.actor("agent", [g2]);
    const req = await W.actor("employee");
    const mine = await W.ticket({ requester: req, group: g1.id, subject: "Switch down" });
    const theirs = await W.ticket({ requester: req, group: g2.id, subject: "Printer jam" });
    const ref = await draft(agent);
    expect(await linkTicket(deps, agent, ref, mine.reference)).toEqual({ linked: true });
    await linkTicket(deps, agent, ref, mine.reference);
    const ghost = await fail(linkTicket(deps, agent, ref, "INC9999999"));
    const hidden = await fail(linkTicket(deps, agent, ref, theirs.reference));
    expect([hidden.status, hidden.message]).toEqual([ghost.status, ghost.message]);
    expect(await prisma.changeTicketLink.count()).toBe(1);
    await linkTicket(deps, outsider, ref, theirs.reference);
    expect((await getChange(prisma, agent, ref)).tickets.map((t) => t.reference)).toEqual([mine.reference]);
    expect((await getChange(prisma, outsider, ref)).tickets.map((t) => t.reference)).toEqual([theirs.reference]);
    expect((await getChange(prisma, s.admin, ref)).tickets).toHaveLength(2);
    expect((await fail(linkTicket(deps, req, ref, mine.reference))).status).toBe(403);
    expect(await unlinkTicket(deps, agent, ref, mine.reference)).toEqual({ linked: false });
    expect((await fail(unlinkTicket(deps, agent, ref, mine.reference))).status).toBe(404);
    await move(agent, ref, "cancelled");
    expect((await fail(linkTicket(deps, agent, ref, mine.reference))).status).toBe(409);
  });
});

describe("notifications", () => {
  const handlers = buildChangeHandlers({ db: prisma });
  let n = 0;
  const run = async (kind: string, changeId: string) => { const j: ClaimedJob = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, kind, payload: { changeId }, attempts: 1, maxAttempts: 8, dedupeKey: `${kind}:k${n}` }; await handlers[kind](j); return j; };

  it("the CAB is asked once (only members who still have a vote); the requester and owner hear the outcome; re-running adds nothing", async () => {
    const s = await scene(3);
    const ref = await draft(s.requester);
    await submit(s.requester, ref);
    const c = await row(ref);
    await vote(s.cab[0], ref, "approved");
    const j = await run("notify.change_submitted", c.id);
    const asked = await prisma.notification.findMany({ where: { type: "change_submitted" } });
    expect(asked.map((x) => x.recipientEmployeeId).sort()).toEqual([s.cab[1].employeeId, s.cab[2].employeeId].sort()); // cab[0] already voted: no longer pending
    expect(asked[0].link).toBe(`/desk/changes/${ref}`);
    await handlers["notify.change_submitted"](j); // the SAME job again (a retry): nothing new
    expect(await prisma.notification.count({ where: { type: "change_submitted" } })).toBe(2);

    await vote(s.cab[1], ref, "approved");
    await run("notify.change_decided", c.id);
    const told = await prisma.notification.findMany({ where: { type: "change_approved" } });
    expect(told.map((x) => x.recipientEmployeeId)).toEqual([s.requester.employeeId]); // requester is also the owner: one notice
    expect(await prisma.job.count({ where: { kind: "notify.email" } })).toBeGreaterThanOrEqual(3);
  });

  it("does nothing when the change has moved on, is archived, or the id is malformed", async () => {
    const s = await scene(3);
    const ref = await draft(s.requester);
    const c = await row(ref);
    await run("notify.change_submitted", c.id); // still a draft
    await run("notify.change_decided", c.id);
    await handlers["notify.change_decided"]({ id: "00000000-0000-4000-8000-000000000999", kind: "notify.change_decided", payload: { changeId: "nope" }, attempts: 1, maxAttempts: 8, dedupeKey: "k" });
    expect(await prisma.notification.count()).toBe(0);
  });
});

describe("calendar page start", () => {
  it("uses a valid ?from date, and the start of today (UTC) for anything else", () => {
    const now = new Date("2026-04-10T15:30:00Z");
    expect(calendarStart("2026-05-01", now).toISOString()).toBe("2026-05-01T00:00:00.000Z");
    for (const bad of [undefined, "", "yesterday", "2026-13-40", "2026-02-30", "2026-5-1", "2026-04-10T00:00"]) expect(calendarStart(bad, now).toISOString(), String(bad)).toBe("2026-04-10T00:00:00.000Z");
  });
});
