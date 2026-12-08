import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { BASE, contextFor, makeUser, PNG, prisma, type TestUser } from "./support";

// The UAT journey (docs/testing/uat-scripts.md, script 1) driven end to end in a real browser, one actor after another.
test.describe.configure({ mode: "serial" });

let employee: TestUser, agent: TestUser, manager: TestUser, admin: TestUser;
const ctx: Record<string, BrowserContext> = {};
let reference = "";

test.beforeAll(async ({ browser }) => {
  const triage = await prisma.assignmentGroup.create({ data: { name: "Service desk", isTriage: true } });
  employee = await makeUser("employee", { name: "Erin Employee" });
  agent = await makeUser("agent", { name: "Alan Agent", groups: [triage.id] });
  manager = await makeUser("manager", { name: "Maya Manager" });
  admin = await makeUser("admin", { name: "Ada Admin" });
  for (const [k, u] of Object.entries({ employee, agent, manager, admin })) ctx[k] = await contextFor(browser, u);
});
test.afterAll(async () => { await Promise.all(Object.values(ctx).map((c) => c.close())); await prisma.$disconnect(); });

const open = async (c: BrowserContext, path: string): Promise<Page> => { const p = await c.newPage(); await p.goto(path); return p; };
const messages = async (visibility?: "public" | "internal") => (await prisma.ticketMessage.findMany({ where: { ticket: { reference }, ...(visibility ? { visibility } : {}) } })).map((m) => m.body);
const statusOf = async () => (await prisma.ticket.findUniqueOrThrow({ where: { reference } })).status;

test("1. an employee reports an issue with a screenshot", async () => {
  const p = await open(ctx.employee, "/my/tickets/new");
  await p.getByLabel("Subject").fill("Printer on floor 3 jams every page");
  await p.getByLabel("Description").fill("It started this morning. Photo attached.");
  await p.getByLabel("Attachments (optional)").setInputFiles({ name: "jam.png", mimeType: "image/png", buffer: PNG });
  await expect(p.getByText("jam.png")).toBeVisible();
  await p.getByRole("button", { name: "Submit ticket" }).click();
  await p.waitForURL(/\/my\/tickets\/INC\d+/);
  reference = p.url().match(/INC\d+/)![0];
  await expect(p.getByRole("heading", { name: /Printer on floor 3 jams every page/ })).toBeVisible();
  await expect(p.getByText("jam.png")).toBeVisible();
  const t = await prisma.ticket.findUniqueOrThrow({ where: { reference }, include: { attachments: true } });
  expect(t).toMatchObject({ requesterEmployeeId: employee.employeeId, createdByEmployeeId: employee.employeeId, status: "new" });
  expect(t.attachments.map((a) => [a.fileName, a.status])).toEqual([["jam.png", "linked"]]);
  await p.close();
});

test("2. the new ticket waits in triage; the agent takes it, starts work and asks for information", async () => {
  const p = await open(ctx.agent, "/desk?view=unassigned");
  await p.getByRole("link", { name: reference }).first().click();
  await p.waitForURL(new RegExp(reference));
  await p.getByRole("button", { name: "Assign to me" }).click();
  await expect.poll(async () => (await prisma.ticket.findUniqueOrThrow({ where: { reference } })).assigneeEmployeeId).toBe(agent.employeeId);
  await p.getByRole("button", { name: "Start work" }).click();
  await expect.poll(statusOf).toBe("in_progress");
  await p.getByRole("button", { name: "Put on hold…" }).click();
  await p.getByLabel("Why is it on hold?").selectOption("awaiting_requester");
  await p.getByRole("button", { name: "Put on hold", exact: true }).click();
  await expect.poll(statusOf).toBe("on_hold");
  await p.getByLabel("Reply").fill("Which printer is it? Please send the label on the front.");
  await p.getByRole("button", { name: "Send reply" }).click();
  await expect.poll(() => messages("public")).toEqual([expect.stringContaining("Which printer is it?")]);
  await p.close();
});

test("3. the employee sees the question and replies; internal notes stay hidden from them", async () => {
  const a = await open(ctx.agent, `/desk/tickets/${reference}`);
  await a.getByLabel("Internal note (agents only)").check();
  await a.getByLabel("Internal note (not visible to the requester)").fill("SECRET-INTERNAL-NOTE");
  await a.getByRole("button", { name: "Add note" }).click();
  await expect.poll(() => messages("internal")).toEqual(["SECRET-INTERNAL-NOTE"]);
  await a.close();

  const p = await open(ctx.employee, `/my/tickets/${reference}`);
  await expect(p.getByText("Which printer is it?")).toBeVisible();
  await expect(p.getByText("SECRET-INTERNAL-NOTE")).toHaveCount(0);
  await p.getByLabel("Reply").fill("It is the HP labelled PR-0312.");
  await p.getByRole("button", { name: "Send reply" }).click();
  await expect.poll(() => messages("public")).toHaveLength(2);
  await p.close();
});

test("4. the agent resolves it; the employee reopens it, then confirms the second fix", async () => {
  let a = await open(ctx.agent, `/desk/tickets/${reference}`);
  expect(await statusOf()).toBe("in_progress"); // the employee's reply took it off hold by itself
  await a.getByRole("button", { name: "Resolve…" }).click();
  await a.getByLabel("What was done? (optional)").fill("Cleared the jam and replaced the roller.");
  await a.getByRole("button", { name: "Resolve ticket" }).click();
  await expect.poll(statusOf).toBe("resolved");
  await a.close();

  const e = await open(ctx.employee, `/my/tickets/${reference}`);
  await expect(e.getByText("Cleared the jam and replaced the roller.")).toBeVisible();
  await e.getByRole("button", { name: "Reopen, it is not fixed" }).click();
  await expect.poll(statusOf).toBe("in_progress");

  a = await open(ctx.agent, `/desk/tickets/${reference}`);
  await a.getByRole("button", { name: "Resolve…" }).click();
  await a.getByRole("button", { name: "Resolve ticket" }).click();
  await expect.poll(statusOf).toBe("resolved");
  await a.close();

  await e.reload();
  await e.getByRole("button", { name: "Confirm it is resolved" }).click();
  await expect.poll(statusOf).toBe("closed");
  const t = await prisma.ticket.findUniqueOrThrow({ where: { reference } });
  expect(t.reopenCount).toBe(1);
  await e.close();
});

test("5. the whole history is recorded: events, audit entries, and notifications for the right people", async () => {
  const t = await prisma.ticket.findUniqueOrThrow({ where: { reference } });
  const events = (await prisma.ticketEvent.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: "asc" } })).map((x) => x.type);
  expect(events[0]).toBe("created");
  expect(events).toContain("status_changed");
  expect(await prisma.auditLog.count({ where: { ticketId: t.id } })).toBeGreaterThanOrEqual(8);
  // the requester was told about the agent's public reply and the resolution, never about the internal note
  const mine = await prisma.notification.findMany({ where: { recipientEmployeeId: employee.employeeId } });
  expect(mine.length).toBeGreaterThan(0);
  expect(mine.some((x) => x.body.includes("SECRET-INTERNAL-NOTE") || x.title.includes("SECRET-INTERNAL-NOTE"))).toBe(false);
});

test("6. a manager reviews the dashboard and downloads the CSV; an admin edits a group", async () => {
  const m = await open(ctx.manager, "/admin/reports");
  await expect(m.getByText("Created in period")).toBeVisible();
  const href = await m.getByRole("link", { name: "Download CSV" }).getAttribute("href");
  const csv = await m.request.get(href!);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const text = await csv.text();
  expect(text).toContain(reference);
  expect(text).not.toContain("SECRET-INTERNAL-NOTE");
  await m.close();

  const a = await open(ctx.admin, "/admin/groups");
  await a.getByLabel("Name", { exact: true }).fill("Network team");
  await a.getByRole("main").getByRole("button", { name: /create|add/i }).first().click(); // the shell has its own "Create Ticket"
  await expect.poll(async () => prisma.assignmentGroup.count({ where: { name: "Network team" } })).toBe(1);
  expect(await prisma.auditLog.count({ where: { action: { startsWith: "group." } } })).toBeGreaterThan(0);
  await a.close();
  void BASE;
});
