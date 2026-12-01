import { expect, test } from "@playwright/test";
import { contextFor, makeUser, prisma } from "./support";

test.afterAll(async () => { await prisma.$disconnect(); });

test("an agent raises a change, the CAB votes, it is scheduled and shows on the calendar with its conflict; employees see nothing", async ({ browser }) => {
  const tag = Math.random().toString(36).slice(2, 6);
  const requester = await makeUser("agent", { name: "Ravi Requester" });
  const cab1 = await makeUser("manager", { name: "Cora Cab" }), cab2 = await makeUser("agent", { name: "Dev Cab" });
  const employee = await makeUser("employee");
  await prisma.companySetting.upsert({ where: { key: "change.cabEmployeeIds" }, create: { key: "change.cabEmployeeIds", value: [cab1.employeeId, cab2.employeeId] }, update: { value: [cab1.employeeId, cab2.employeeId] } });

  const raise = async (title: string, start: string, end: string) => {
    const p = await (await contextFor(browser, requester)).newPage();
    await p.goto("/desk/changes/new");
    await p.getByLabel("Title").fill(title);
    await p.getByLabel("What is changing and why").fill("Replace the firmware on the core switch.");
    await p.getByLabel(/^Implementation plan/).fill("Upload, reboot, verify.");
    await p.getByLabel(/^Back-out plan/).fill("Reinstall the previous image.");
    await p.getByLabel("Planned start (UTC)").fill(start);
    await p.getByLabel("Planned end (UTC)").fill(end);
    await p.getByRole("button", { name: "Create draft" }).click();
    await p.waitForURL(/\/desk\/changes\/CHG\d+/);
    return { page: p, reference: p.url().match(/CHG\d+/)![0] };
  };

  const one = await raise(`Core switch upgrade ${tag}`, "2031-06-10T22:00", "2031-06-11T02:00");
  await expect(one.page.getByRole("button", { name: "Submit for approval" })).toBeVisible();
  await one.page.getByRole("button", { name: "Submit for approval" }).click();
  await expect.poll(async () => (await prisma.changeRequest.findUniqueOrThrow({ where: { reference: one.reference } })).status).toBe("submitted");
  expect(await prisma.changeApproval.count({ where: { change: { reference: one.reference }, state: "pending" } })).toBe(2);

  // the CAB members vote; a vote needs a reason to reject
  const c1 = await (await contextFor(browser, cab1)).newPage();
  await c1.goto(`/desk/changes/${one.reference}`);
  await c1.getByRole("button", { name: "Reject" }).click();
  await expect(c1.getByText(/Please give a reason/)).toBeVisible();
  await c1.getByRole("button", { name: "Approve" }).click();
  await expect.poll(async () => (await prisma.changeApproval.findFirstOrThrow({ where: { change: { reference: one.reference }, approverEmployeeId: cab1.employeeId } })).state).toBe("approved");
  expect((await prisma.changeRequest.findUniqueOrThrow({ where: { reference: one.reference } })).status).toBe("submitted"); // one of two is not more than half
  const c2 = await (await contextFor(browser, cab2)).newPage();
  await c2.goto(`/desk/changes/${one.reference}`);
  await c2.getByRole("button", { name: "Approve" }).click();
  await expect.poll(async () => (await prisma.changeRequest.findUniqueOrThrow({ where: { reference: one.reference } })).status).toBe("approved");

  // the requester schedules it
  await one.page.reload();
  await one.page.getByRole("button", { name: "Mark as scheduled" }).click();
  await expect.poll(async () => (await prisma.changeRequest.findUniqueOrThrow({ where: { reference: one.reference } })).status).toBe("scheduled");

  // an overlapping second change, awaiting approval, shows as tentative and both show the overlap
  const two = await raise(`Firewall rule clean-up ${tag}`, "2031-06-11T01:00", "2031-06-11T03:00");
  await two.page.getByRole("button", { name: "Submit for approval" }).click();
  await expect.poll(async () => (await prisma.changeRequest.findUniqueOrThrow({ where: { reference: two.reference } })).status).toBe("submitted");
  const cal = await (await contextFor(browser, requester)).newPage();
  await cal.goto("/desk/changes/calendar?from=2031-06-01");
  await expect(cal.getByText(`Core switch upgrade ${tag}`)).toBeVisible();
  await expect(cal.getByText(/tentative/)).toBeVisible();
  await expect(cal.getByRole("note").filter({ hasText: two.reference })).toBeVisible();

  // the history is on the page; employees get nothing, in the browser or the API
  await one.page.reload();
  await expect(one.page.getByRole("region", { name: "History" })).toContainText("vote");
  const ec = await contextFor(browser, employee);
  const e = await ec.newPage();
  await e.goto("/desk/changes");
  await expect(e.getByRole("main")).not.toContainText("Change requests");
  expect((await ec.request.get("/api/changes")).status()).toBe(403);
  expect((await ec.request.get(`/api/changes/${one.reference}`)).status()).toBe(403);
});
