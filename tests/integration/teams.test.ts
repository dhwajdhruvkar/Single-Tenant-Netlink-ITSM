import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { ClaimedJob, HandlerRegistry } from "@/modules/jobs/runner";
import { buildNotificationHandlers, type TeamsDeps } from "@/modules/notifications/dispatcher";
import { TeamsNotConfiguredError, type TeamsMessage, type TeamsNotifier } from "@/modules/notifications/teamsPorts";
import { sendTeamsTest } from "@/modules/notifications/teamsTest";
import { GroupCreate, GroupUpdate, updateGroup } from "@/modules/admin/groups";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
beforeEach(async () => { await resetDatabase(prisma); posts.length = 0; });
afterAll(async () => { await disconnect(); });

const BASE = "https://itsm.example.test/";
const URL_SECRET = "https://prod-1.westeurope.logic.azure.com/workflows/SECRETPATH/invoke?sig=SECRETSIG";
const posts: { url: string; message: TeamsMessage }[] = [];
const fakeNotifier = (fail?: Error): TeamsNotifier => ({ provider: "webhook", post: async (url, message) => { if (fail) throw fail; posts.push({ url, message }); } });
const teams = (over: Partial<TeamsDeps> & { env?: Record<string, string> } = {}): TeamsDeps => ({
  enabled: () => true, notifier: () => fakeNotifier(), includeSubject: false,
  resolveWebhook: (ref) => (over.env ?? { TEAMS_WEBHOOK_DESK: URL_SECRET })[ref] ?? null, ...over,
});
const handlers = (t?: TeamsDeps): HandlerRegistry => buildNotificationHandlers({ db: prisma, mail: () => ({ provider: "noop", send: async () => {} }), appBaseUrl: BASE, teams: t });
let seq = 0;
const job = (kind: string, payload: object, dedupeKey = `${kind}:k${++seq}`): ClaimedJob => ({ id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`, kind, payload, attempts: 1, maxAttempts: 8, dedupeKey });
const teamsJobs = () => prisma.job.findMany({ where: { kind: "notify.teams" }, orderBy: { createdAt: "asc" } });

async function scene(groupOver: Record<string, unknown> = { teamsWebhookUrlRef: "TEAMS_WEBHOOK_DESK" }) {
  const g = await prisma.assignmentGroup.create({ data: { name: "Service desk", ...groupOver } });
  const requester = await W.actor("employee", [], { displayName: "Rita" });
  const t = await W.ticket({ requester, group: g.id, subject: "VPN [click](http://evil) **down**", priority: "p2" });
  return { g, requester, t };
}

describe("when a Teams job is created", () => {
  it("a new ticket in a group with a webhook setting creates exactly one job, even if the dispatch is retried; the job holds no URL", async () => {
    const s = await scene();
    const h = handlers(teams());
    const j = job("notify.ticket_created", { ticketId: s.t.id, recipientEmployeeId: s.requester.employeeId }, "created:k1");
    await h["notify.ticket_created"](j);
    await h["notify.ticket_created"](j);
    const jobs = await teamsJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toEqual({ ticketId: s.t.id, event: "created" });
    expect(JSON.stringify(jobs)).not.toMatch(/SECRET|logic\.azure/);
  });

  it.each([
    ["Teams is switched off", () => teams({ enabled: () => false }), { teamsWebhookUrlRef: "TEAMS_WEBHOOK_DESK" }],
    ["the platform has no Teams wiring", () => undefined, { teamsWebhookUrlRef: "TEAMS_WEBHOOK_DESK" }],
    ["the group has no webhook setting", () => teams(), { teamsWebhookUrlRef: null }],
    ["the group is inactive", () => teams(), { teamsWebhookUrlRef: "TEAMS_WEBHOOK_DESK", active: false }],
  ])("no job when %s", async (_n, deps, groupOver) => {
    const s = await scene(groupOver);
    await handlers(deps())["notify.ticket_created"](job("notify.ticket_created", { ticketId: s.t.id, recipientEmployeeId: s.requester.employeeId }));
    expect(await teamsJobs()).toHaveLength(0);
  });

  it("a ticket with no group never creates one", async () => {
    const requester = await W.actor("employee");
    const t = await W.ticket({ requester });
    await handlers(teams())["notify.ticket_created"](job("notify.ticket_created", { ticketId: t.id, recipientEmployeeId: requester.employeeId }));
    expect(await teamsJobs()).toHaveLength(0);
  });

  it("an SLA breach creates a job saying which target; resolved tickets are skipped when it runs", async () => {
    const s = await scene();
    const h = handlers(teams());
    await h["notify.sla_breached"](job("notify.sla_breached", { ticketId: s.t.id, kind: "response" }, "breach:k1"));
    const [j] = await teamsJobs();
    expect(j.payload).toEqual({ ticketId: s.t.id, event: "sla_breached", kind: "response" });
    await h["notify.teams"](job("notify.teams", j.payload as object));
    expect(posts).toHaveLength(1);
    expect(posts[0].message.title).toBe(`SLA breached: ${s.t.reference}`);
    expect(posts[0].message.facts).toContainEqual(["Target", "first response"]);
    await prisma.ticket.update({ where: { id: s.t.id }, data: { status: "resolved", resolvedAt: new Date() } });
    await h["notify.teams"](job("notify.teams", j.payload as object));
    expect(posts).toHaveLength(1);
  });
});

describe("posting", () => {
  it("posts reference, priority, status and a link to the group's webhook, and by default NOT the subject", async () => {
    const s = await scene();
    await handlers(teams())["notify.teams"](job("notify.teams", { ticketId: s.t.id, event: "created" }));
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe(URL_SECRET);
    expect(posts[0].message).toEqual({
      title: `New ticket in Service desk: ${s.t.reference}`,
      facts: [["Reference", s.t.reference], ["Priority", "P2"], ["Status", "new"]],
      linkTitle: "Open ticket", linkUrl: `https://itsm.example.test/desk/tickets/${s.t.reference}`,
    });
    expect(JSON.stringify(posts[0].message)).not.toMatch(/VPN|Rita|evil/);
  });

  it("includes the subject only when configured to", async () => {
    const s = await scene();
    await handlers(teams({ includeSubject: true }))["notify.teams"](job("notify.teams", { ticketId: s.t.id, event: "created" }));
    expect(posts[0].message.text).toBe("VPN [click](http://evil) **down**"); // escaped later by the card builder (unit-tested)
  });

  it("ignores archived tickets, unknown tickets, malformed ids and groups that lost their setting", async () => {
    const s = await scene();
    const h = handlers(teams());
    await h["notify.teams"](job("notify.teams", { ticketId: "00000000-0000-0000-0000-000000000000", event: "created" }));
    await h["notify.teams"](job("notify.teams", { ticketId: "not-a-uuid", event: "created" }));
    await h["notify.teams"](job("notify.teams", { event: "created" }));
    await prisma.assignmentGroup.update({ where: { id: s.g.id }, data: { teamsWebhookUrlRef: null } });
    await h["notify.teams"](job("notify.teams", { ticketId: s.t.id, event: "created" }));
    expect(posts).toHaveLength(0);
    await prisma.assignmentGroup.update({ where: { id: s.g.id }, data: { teamsWebhookUrlRef: "TEAMS_WEBHOOK_DESK" } });
    await prisma.ticket.update({ where: { id: s.t.id }, data: { archivedAt: new Date() } });
    await h["notify.teams"](job("notify.teams", { ticketId: s.t.id, event: "created" }));
    expect(posts).toHaveLength(0);
  });

  it("switched off after queueing: the job does nothing and does not fail", async () => {
    const s = await scene();
    await handlers(teams({ enabled: () => false }))["notify.teams"](job("notify.teams", { ticketId: s.t.id, event: "created" }));
    expect(posts).toHaveLength(0);
  });

  it("a missing or disallowed setting fails loudly (so it shows as a dead job), naming the setting but never a URL", async () => {
    const s = await scene();
    const err = await handlers(teams({ env: {} }))["notify.teams"](job("notify.teams", { ticketId: s.t.id, event: "created" })).catch((e: Error) => e);
    expect(err).toBeInstanceOf(TeamsNotConfiguredError);
    expect((err as Error).message).toContain("TEAMS_WEBHOOK_DESK");
    expect((err as Error).message).toContain("Service desk");
  });

  it("a Teams outage is an error the job runner retries (the job is not swallowed)", async () => {
    const s = await scene();
    const h = handlers(teams({ notifier: () => fakeNotifier(new Error("Teams webhook answered 503")) }));
    await expect(h["notify.teams"](job("notify.teams", { ticketId: s.t.id, event: "created" }))).rejects.toThrow("503");
  });
});

describe("administration", () => {
  it("only admins set the webhook setting name, and only a TEAMS_WEBHOOK_* name is accepted (never a URL)", async () => {
    const admin = await W.actor("admin");
    const g = await prisma.assignmentGroup.create({ data: { name: "Desk" } });
    for (const bad of [URL_SECRET, "DATABASE_URL", "teams_webhook_x", "TEAMS_WEBHOOK_"]) expect(GroupUpdate.safeParse({ teamsWebhookUrlRef: bad }).success, bad).toBe(false);
    expect(GroupCreate.safeParse({ name: "New", teamsWebhookUrlRef: "TEAMS_WEBHOOK_NEW" }).success).toBe(true);
    await updateGroup({ db: prisma }, admin, g.id, { teamsWebhookUrlRef: "TEAMS_WEBHOOK_DESK" });
    expect((await prisma.assignmentGroup.findUniqueOrThrow({ where: { id: g.id } })).teamsWebhookUrlRef).toBe("TEAMS_WEBHOOK_DESK");
    await updateGroup({ db: prisma }, admin, g.id, { teamsWebhookUrlRef: null });
    expect((await prisma.assignmentGroup.findUniqueOrThrow({ where: { id: g.id } })).teamsWebhookUrlRef).toBeNull();
    for (const role of ["employee", "agent", "manager"] as const) await expect(updateGroup({ db: prisma }, await W.actor(role), g.id, { teamsWebhookUrlRef: "TEAMS_WEBHOOK_X" })).rejects.toMatchObject({ status: 403 });
  });

  it("the test message: admin only; explains what is missing in words; posts when everything is in place; audited", async () => {
    const admin = await W.actor("admin");
    const g = await prisma.assignmentGroup.create({ data: { name: "Desk", teamsWebhookUrlRef: "TEAMS_WEBHOOK_DESK" } });
    const bare = await prisma.assignmentGroup.create({ data: { name: "Bare" } });
    const run = (a: typeof admin, id: string, t: TeamsDeps) => sendTeamsTest({ db: prisma, teams: t, appBaseUrl: BASE }, a, id);
    for (const role of ["employee", "agent", "manager"] as const) await expect(run(await W.actor(role), g.id, teams())).rejects.toMatchObject({ status: 403 });
    await expect(run(admin, g.id, teams({ enabled: () => false }))).rejects.toMatchObject({ code: "TEAMS_OFF" });
    await expect(run(admin, bare.id, teams())).rejects.toMatchObject({ code: "TEAMS_NO_SETTING" });
    await expect(run(admin, g.id, teams({ env: {} }))).rejects.toMatchObject({ code: "TEAMS_SETTING_EMPTY" });
    await expect(run(admin, "nope", teams())).rejects.toMatchObject({ status: 404 });
    const failing = await run(admin, g.id, teams({ notifier: () => fakeNotifier(new Error("Teams webhook answered 400")) })).catch((e: Error) => e);
    expect((failing as Error).message).toContain("400");
    expect((failing as Error).message).not.toMatch(/SECRET|logic\.azure/);
    expect(await run(admin, g.id, teams())).toEqual({ posted: true });
    expect(posts).toHaveLength(1);
    expect(posts[0].message.title).toBe("Test message for Desk");
    expect(await prisma.auditLog.count({ where: { action: "group.teams_test" } })).toBe(1);
  });
});
