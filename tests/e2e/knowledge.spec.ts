import { expect, test } from "@playwright/test";
import { contextFor, makeUser, prisma } from "./support";

test.afterAll(async () => { await prisma.$disconnect(); });

test("an agent drafts and submits an article, a manager publishes it, an employee finds it, gets it suggested on the ticket form, and never sees drafts or agent-only articles", async ({ browser }) => {
  const agent = await makeUser("agent"), manager = await makeUser("manager"), employee = await makeUser("employee");
  const title = `Reset a forgotten password ${Math.random().toString(36).slice(2, 6)}`;
  const word = title.split(" ").pop()!;

  // agent writes a draft containing markup, which must stay text
  const a = await (await contextFor(browser, agent)).newPage();
  await a.goto("/desk/kb/new");
  await a.getByLabel("Title").fill(title);
  await a.getByLabel(/^Text/).fill("Open the self-service portal.\n\nThen choose <b>Forgot password</b> <img src=x onerror=alert(1)>");
  await a.getByRole("button", { name: "Create draft" }).click();
  await a.waitForURL(/\/desk\/kb\/[0-9a-f-]{36}/);
  const id = a.url().split("/").pop()!;
  await a.getByRole("button", { name: "Submit for review" }).click();
  await expect.poll(async () => (await prisma.knowledgeArticle.findUniqueOrThrow({ where: { id } })).status).toBe("in_review");
  await a.reload();
  await expect(a.getByRole("button", { name: "Publish" })).toHaveCount(0); // agents cannot publish
  const slug = (await prisma.knowledgeArticle.findUniqueOrThrow({ where: { id } })).slug;

  // before publishing, readers get a 404 and search finds nothing
  const ec = await contextFor(browser, employee);
  const e = await ec.newPage();
  expect((await e.goto(`/kb/${slug}`))?.status()).toBe(404);
  expect((await ec.request.get(`/api/kb/${slug}`)).status()).toBe(404);
  expect((await (await ec.request.get(`/api/kb?q=${word}`)).json()).data).toEqual([]);
  expect((await ec.request.get("/api/kb/manage")).status()).toBe(403);

  // manager publishes
  const m = await (await contextFor(browser, manager)).newPage();
  await m.goto(`/desk/kb/${id}`);
  await m.getByRole("button", { name: "Publish" }).click();
  await expect.poll(async () => (await prisma.knowledgeArticle.findUniqueOrThrow({ where: { id } })).status).toBe("published");

  // employee: search, read (markup is text), and the suggestion on the ticket form
  await e.goto("/kb");
  await e.getByLabel("Search articles").fill(word);
  await e.getByRole("button", { name: "Search" }).click();
  await e.getByRole("link", { name: title }).click();
  await expect(e.getByRole("heading", { name: title })).toBeVisible();
  await expect(e.getByRole("main")).toContainText("<b>Forgot password</b>");
  expect(await e.locator("main b, main img").count()).toBe(0);

  await e.goto("/my/tickets/new");
  await e.getByLabel("Subject").fill(`I forgot my password ${word}`);
  await expect(e.getByRole("complementary", { name: "Suggested articles" }).getByRole("link", { name: title })).toBeVisible();

  // agent-only article: invisible to the employee, visible to the agent
  const internal = await prisma.knowledgeArticle.create({ data: { slug: `internal-${word}`, title: `Internal runbook ${word}`, body: "agents only", audience: "agents", status: "published", authorEmployeeId: agent.employeeId } });
  expect((await ec.request.get(`/api/kb/${internal.slug}`)).status()).toBe(404);
  expect((await (await ec.request.get(`/api/kb?q=runbook`)).json()).data).toEqual([]);
  const ac = await contextFor(browser, agent);
  expect((await ac.request.get(`/api/kb/${internal.slug}`)).status()).toBe(200);
});
