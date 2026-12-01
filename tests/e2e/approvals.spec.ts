import { expect, test } from "@playwright/test";
import { contextFor, makeUser, prisma } from "./support";

test.afterAll(async () => { await prisma.$disconnect(); });

test("a request in an approval category waits for the requester's manager, who approves or rejects it from the approvals page", async ({ browser }) => {
  const tag = Math.random().toString(36).slice(2, 6);
  const group = await prisma.assignmentGroup.create({ data: { name: `Hardware ${tag}` } });
  const category = await prisma.category.create({ data: { name: `Laptop request ${tag}`, requiresApproval: true, defaultGroupId: group.id, ticketTypes: ["service_request"] } });
  const manager = await makeUser("employee", { name: "Maya Manager" });
  const requester = await makeUser("employee", { name: "Rita Requester" });
  await prisma.employee.update({ where: { id: requester.employeeId }, data: { managerId: manager.employeeId } });
  const agent = await makeUser("agent", { groups: [group.id] });
  const stranger = await makeUser("employee");

  const submit = async (subject: string) => {
    const p = await (await contextFor(browser, requester)).newPage();
    await p.goto("/my/tickets/new");
    await p.getByLabel("I need something").check();
    await p.getByLabel("Category").selectOption({ label: category.name });
    await p.getByLabel("Subject").fill(subject);
    await p.getByLabel("Description").fill("Please order a laptop for the new designer.");
    await p.getByRole("button", { name: "Submit ticket" }).click();
    await p.waitForURL(/\/my\/tickets\/REQ\d+/);
    return { page: p, reference: p.url().match(/REQ\d+/)![0] };
  };

  // 1. the request waits; the requester sees why
  const first = await submit("Laptop for design hire");
  await expect(first.page.getByText(/awaiting approval/i).first()).toBeVisible();
  await expect(first.page.getByText(/waiting for\s+Maya Manager/)).toBeVisible();
  expect((await prisma.ticket.findUniqueOrThrow({ where: { reference: first.reference } })).status).toBe("on_hold");

  // 2. the group's agent cannot start work on it
  const ac = await contextFor(browser, agent);
  const a = await ac.newPage();
  await a.goto(`/desk/tickets/${first.reference}`);
  await expect(a.getByRole("button", { name: "Start work" })).toHaveCount(0);

  // 3. a stranger cannot decide it (the approval id is guessable only by the approver)
  const approval = await prisma.approval.findFirstOrThrow({ where: { ticket: { reference: first.reference } } });
  const sc = await contextFor(browser, stranger);
  expect((await sc.request.post(`/api/approvals/${approval.id}/decide`, { data: { decision: "approved" }, headers: { Origin: "http://localhost:3210" } })).status()).toBe(404);

  // 4. the manager sees it, must give a reason to reject, then approves
  const m = await (await contextFor(browser, manager)).newPage();
  await m.goto("/my/tickets");
  await m.getByRole("link", { name: /Approvals waiting for you \(1\)/ }).click();
  await expect(m.getByRole("heading", { name: new RegExp(first.reference) })).toBeVisible();
  await expect(m.getByText("Please order a laptop for the new designer.")).toBeVisible();
  await m.getByRole("button", { name: "Reject" }).click();
  await expect(m.getByText(/Please give a reason/)).toBeVisible();
  expect((await prisma.approval.findUniqueOrThrow({ where: { id: approval.id } })).state).toBe("pending");
  await m.getByRole("button", { name: "Approve" }).click();
  await expect.poll(async () => (await prisma.approval.findUniqueOrThrow({ where: { id: approval.id } })).state).toBe("approved");
  await expect(m.getByText(/You approved this/)).toBeVisible();

  // 5. the ticket is now an ordinary open ticket and the requester sees the approval
  await expect.poll(async () => (await prisma.ticket.findUniqueOrThrow({ where: { reference: first.reference } })).status).toBe("new");
  await first.page.reload();
  await expect(first.page.getByText(/approved by\s+Maya Manager/)).toBeVisible();
  await a.reload();
  await expect(a.getByRole("button", { name: "Start work" })).toBeVisible();

  // 6. a second request is rejected with a reason the requester can read; the ticket is cancelled
  const second = await submit("Second laptop");
  await m.goto("/my/approvals");
  await m.getByLabel(/Comment/).first().fill("Use the pool laptop");
  await m.getByRole("button", { name: "Reject" }).first().click();
  await expect.poll(async () => (await prisma.ticket.findUniqueOrThrow({ where: { reference: second.reference } })).status).toBe("cancelled");
  await second.page.reload();
  await expect(second.page.getByText(/Use the pool laptop/)).toBeVisible();
});
