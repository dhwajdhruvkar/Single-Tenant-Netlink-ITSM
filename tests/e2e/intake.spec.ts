import { expect, test } from "@playwright/test";
import { contextFor, makeUser, prisma } from "./support";

test.afterAll(async () => { await prisma.$disconnect(); });

const held = (tag: string, n: number) => prisma.inboundEmail.create({ data: { internetMessageId: `<e2e-${tag}-${n}@mail.example>`, graphMessageId: `AAMke2e${tag}${n}0000000=`, fromAddress: `stranger${n}@other.example`, fromName: "Sam Stranger", subject: `Laptop setup ${tag} ${n}`, receivedAt: new Date(), status: "held", reason: "unknown_sender", bodyText: `Please set up my laptop. <img src=x onerror=alert(1)> ${tag}` } });

test("an agent files a held e-mail for an employee they choose, or dismisses it; markup in the mail stays text; employees cannot see the list", async ({ browser }) => {
  const tag = Math.random().toString(36).slice(2, 6);
  const agent = await makeUser("agent"), employee = await makeUser("employee");
  const target = await makeUser("employee", { name: `Tess Target${tag}` });
  const a = await held(tag, 1), b = await held(tag, 2);

  const ac = await contextFor(browser, agent);
  const p = await ac.newPage();
  let dialogs = 0;
  p.on("dialog", (d) => { dialogs++; void d.dismiss(); });
  await p.goto("/desk");
  await expect(p.getByRole("link", { name: /E-mails waiting for review/ })).toBeVisible();
  await p.goto("/desk/inbox");
  const card = p.getByRole("listitem").filter({ hasText: `Laptop setup ${tag} 1` });
  await expect(card).toContainText("No employee has this e-mail address.");
  await expect(card).toContainText("<img src=x onerror=alert(1)>"); // shown as text
  expect(await p.locator("main img").count()).toBe(0);
  expect(dialogs).toBe(0);

  // create a ticket for a chosen employee
  await card.getByLabel("Find the employee").fill(`Tess Target${tag}`);
  await card.getByRole("option").first().click();
  await card.getByRole("button", { name: "Create ticket" }).click();
  await expect.poll(async () => (await prisma.inboundEmail.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("processed");
  const row = await prisma.inboundEmail.findUniqueOrThrow({ where: { id: a.id } });
  expect(row.bodyText).toBeNull();
  const ticket = await prisma.ticket.findUniqueOrThrow({ where: { id: row.ticketId! } });
  expect(ticket).toMatchObject({ requesterEmployeeId: target.employeeId, createdByEmployeeId: agent.employeeId, channel: "email" });

  // dismiss the other
  await p.reload();
  await p.getByRole("listitem").filter({ hasText: `Laptop setup ${tag} 2` }).getByRole("button", { name: "Dismiss" }).click();
  await expect.poll(async () => (await prisma.inboundEmail.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("ignored");
  expect((await prisma.inboundEmail.findUniqueOrThrow({ where: { id: b.id } })).bodyText).toBeNull();

  // employees: nothing
  const ec = await contextFor(browser, employee);
  const e = await ec.newPage();
  await e.goto("/desk/inbox");
  await expect(e.getByRole("main")).not.toContainText("waiting for review");
  expect((await ec.request.get("/api/email-intake/held")).status()).toBe(403);
  expect((await ec.request.post(`/api/email-intake/held/${a.id}`, { data: { action: "dismiss" }, headers: { Origin: "http://localhost:3210" } })).status()).toBe(403);
});
