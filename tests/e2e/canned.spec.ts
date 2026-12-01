import { expect, test } from "@playwright/test";
import { contextFor, makeUser, prisma } from "./support";

test.afterAll(async () => { await prisma.$disconnect(); });

test("an admin creates a canned response, an agent inserts it, edits it and sends; an employee never sees the picker", async ({ browser }) => {
  const group = await prisma.assignmentGroup.create({ data: { name: `Desk ${Math.random().toString(36).slice(2, 6)}` } });
  const admin = await makeUser("admin"), agent = await makeUser("agent", { groups: [group.id] }), employee = await makeUser("employee");
  const number = Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT nextval(pg_get_serial_sequence('"Ticket"', 'number')) AS n`)[0].n);
  const t = await prisma.ticket.create({ data: { number, reference: `INC${String(number).padStart(7, "0")}`, type: "incident", channel: "portal", subject: "Canned test", description: "d", impact: "low", urgency: "low", priority: "p4", requesterName: "e", requesterEmployeeId: employee.employeeId, createdByEmployeeId: employee.employeeId, assignmentGroupId: group.id } });

  const a = await (await contextFor(browser, admin)).newPage();
  await a.goto("/admin/canned-responses");
  await a.getByLabel("Name", { exact: true }).fill("Password reset");
  await a.getByLabel("Text", { exact: true }).fill("Please reset your password at the portal.");
  await a.getByRole("button", { name: "Create canned response" }).click();
  await expect.poll(() => prisma.cannedResponse.count({ where: { name: "Password reset" } })).toBe(1);

  const g = await (await contextFor(browser, agent)).newPage();
  await g.goto(`/desk/tickets/${t.reference}`);
  await g.getByLabel("Insert a canned response").selectOption({ label: "Password reset" });
  const box = g.getByLabel("Reply");
  await expect(box).toHaveValue("Please reset your password at the portal.");
  await box.fill("Hi, please reset your password at the portal. Tell us if it fails.");
  await g.getByRole("button", { name: "Send reply" }).click();
  await expect.poll(async () => (await prisma.ticketMessage.findMany({ where: { ticketId: t.id } })).map((m) => m.body)).toEqual(["Hi, please reset your password at the portal. Tell us if it fails."]);

  const e = await (await contextFor(browser, employee)).newPage();
  await e.goto(`/my/tickets/${t.reference}`);
  await expect(e.getByLabel("Reply")).toBeVisible();
  await expect(e.getByLabel("Insert a canned response")).toHaveCount(0);
  expect((await (await contextFor(browser, employee)).request.get("/api/canned-responses")).status()).toBe(403);
});
