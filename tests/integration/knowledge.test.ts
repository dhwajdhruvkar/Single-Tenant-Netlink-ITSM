import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ArticleCreate, ArticleStatus, ArticleUpdate, changeArticleStatus, createArticle, getForAuthors, getPublishedBySlug, listForAuthors, listPublished, searchPublished, slugify, suggestPublished, toSuggestQuery, updateArticle, type Status } from "@/modules/knowledge/service";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
const deps = { db: prisma };
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });
const fail = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { status?: number; code?: string; message: string }; } throw new Error("expected a rejection"); };

async function published(author: Awaited<ReturnType<typeof W.actor>>, manager: Awaited<ReturnType<typeof W.actor>>, title: string, body: string, audience: "employees" | "agents" = "employees") {
  const a = await createArticle(deps, author, { title, body, audience });
  await changeArticleStatus(deps, manager, a.id, { version: 1, to: "published" });
  return a;
}

describe("slugify", () => {
  it.each([["How to reset your password", "how-to-reset-your-password"], ["  Wi-Fi: café & VPN!! ", "wi-fi-cafe-vpn"], ["日本語", "article"], ["Manage", "manage-article"], ["a".repeat(200), "a".repeat(80)]])("%s -> %s", (t, s) => expect(slugify(t)).toBe(s));
});

describe("who can do what", () => {
  it("employees and submitters cannot author; agents draft and submit for review; only managers publish", async () => {
    const agent = await W.actor("agent"), manager = await W.actor("manager");
    for (const role of ["employee", "submitter"] as const) {
      const a = await W.actor(role);
      expect((await fail(createArticle(deps, a, { title: "Nope nope", body: "x", audience: "employees" }))).status, role).toBe(403);
      expect((await fail(listForAuthors(prisma, a))).status, role).toBe(403);
    }
    const art = await createArticle(deps, agent, { title: "Reset your password", body: "Use the portal.", audience: "employees" });
    expect(await changeArticleStatus(deps, agent, art.id, { version: 1, to: "in_review" })).toMatchObject({ status: "in_review" });
    expect((await fail(changeArticleStatus(deps, agent, art.id, { version: 1, to: "published" }))).status).toBe(403);
    expect(await changeArticleStatus(deps, manager, art.id, { version: 1, to: "published" })).toMatchObject({ status: "published" });
    const row = await prisma.knowledgeArticle.findUniqueOrThrow({ where: { id: art.id } });
    expect(row.publishedAt).not.toBeNull();
    // a live article is edited by managers, not by agents
    expect((await fail(updateArticle(deps, agent, art.id, { version: 1, body: "Changed" }))).status).toBe(403);
    expect(await updateArticle(deps, manager, art.id, { version: 1, body: "Changed by manager" })).toEqual({ id: art.id, version: 2 });
  });

  it("only the listed moves exist, and archive/restore need publish rights", async () => {
    const agent = await W.actor("agent"), manager = await W.actor("manager");
    const a = await createArticle(deps, agent, { title: "Some article", body: "b", audience: "employees" });
    const to = (actor: typeof agent, status: Status, v = 1) => changeArticleStatus(deps, actor, a.id, { version: v, to: status });
    expect((await fail(to(agent, "archived"))).code).toBe("KB_TRANSITION");
    expect((await fail(to(manager, "draft"))).code).toBe("KB_TRANSITION"); // draft -> draft
    await to(manager, "published");
    expect((await fail(to(manager, "in_review"))).code).toBe("KB_TRANSITION");
    expect((await fail(to(agent, "archived"))).status).toBe(403);
    await to(manager, "archived");
    expect((await prisma.knowledgeArticle.findUniqueOrThrow({ where: { id: a.id } })).archivedAt).not.toBeNull();
    expect((await fail(to(agent, "draft"))).status).toBe(403);
    await to(manager, "draft");
    expect((await prisma.knowledgeArticle.findUniqueOrThrow({ where: { id: a.id } })).archivedAt).toBeNull();
  });
});

describe("who can read what", () => {
  it("drafts, articles in review and archived ones do not exist for readers; agent-only articles do not exist for employees", async () => {
    const agent = await W.actor("agent"), manager = await W.actor("manager"), emp = await W.actor("employee");
    const draft = await createArticle(deps, agent, { title: "Draft article", body: "secret draft", audience: "employees" });
    const review = await createArticle(deps, agent, { title: "Review article", body: "in review", audience: "employees" });
    await changeArticleStatus(deps, agent, review.id, { version: 1, to: "in_review" });
    const arch = await published(agent, manager, "Archived article", "old", "employees");
    await changeArticleStatus(deps, manager, arch.id, { version: 1, to: "archived" });
    const pub = await published(agent, manager, "Public article", "for everybody", "employees");
    const internal = await published(agent, manager, "Internal article", "agents only", "agents");

    for (const [a, name] of [[draft, "draft"], [review, "review"], [arch, "archived"]] as const) {
      const slug = (await prisma.knowledgeArticle.findUniqueOrThrow({ where: { id: a.id } })).slug;
      for (const who of [emp, agent, manager]) expect((await fail(getPublishedBySlug(prisma, who, slug))).status, `${name} ${who.role}`).toBe(404);
    }
    expect((await getPublishedBySlug(prisma, emp, pub.slug)).title).toBe("Public article");
    expect((await fail(getPublishedBySlug(prisma, emp, internal.slug))).status).toBe(404);
    expect((await fail(getPublishedBySlug(prisma, await W.actor("submitter"), internal.slug))).status).toBe(404);
    expect((await getPublishedBySlug(prisma, agent, internal.slug)).title).toBe("Internal article");
    expect((await listPublished(prisma, emp)).data.map((a) => a.title)).toEqual(["Public article"]);
    expect((await listPublished(prisma, agent)).data.map((a) => a.title)).toEqual(["Internal article", "Public article"]);
    expect((await searchPublished(prisma, emp, "article")).map((a) => a.title)).toEqual(["Public article"]);
    expect((await searchPublished(prisma, emp, "secret")).length).toBe(0);
    expect((await searchPublished(prisma, agent, "agents")).map((a) => a.title)).toEqual(["Internal article"]);
  });
});

describe("search", () => {
  it("finds by title or body, matches word prefixes, ranks title hits first, and ignores operators", async () => {
    const agent = await W.actor("agent"), manager = await W.actor("manager"), emp = await W.actor("employee");
    await published(agent, manager, "Connect to the office VPN", "Install the client and sign in with your work account.");
    await published(agent, manager, "Printing from home", "If the VPN is on, printers may not be found.");
    await published(agent, manager, "Order a new laptop", "Use the catalog.");
    const titles = async (q: string) => (await searchPublished(prisma, emp, q)).map((a) => a.title);
    expect(await titles("vpn")).toEqual(["Connect to the office VPN", "Printing from home"]);
    expect(await titles("lapt")).toEqual(["Order a new laptop"]);
    expect(await titles("sign in account")).toEqual(["Connect to the office VPN"]);
    expect(await titles("vpn & !printers | ('")).toEqual(["Printing from home"]); // operator characters are ignored; the two words are ANDed
    expect(await titles("   ")).toEqual([]);
    expect(await titles("'; DROP TABLE \"KnowledgeArticle\"; --")).toEqual([]);
    expect(await prisma.knowledgeArticle.count()).toBe(3);
  });
});

describe("suggestions for a ticket subject", () => {
  it("a natural sentence finds relevant articles (any significant word, best first), never drafts, never agent-only for employees", async () => {
    const agent = await W.actor("agent"), manager = await W.actor("manager"), emp = await W.actor("employee");
    await published(agent, manager, "Reset a forgotten password", "Open the portal and choose forgot password.");
    await published(agent, manager, "Connect to the VPN", "Install the client.");
    await published(agent, manager, "Agent runbook for passwords", "internal steps", "agents");
    await createArticle(deps, agent, { title: "Password draft", body: "not published", audience: "employees" });
    const titles = async (who: typeof emp, text: string) => (await suggestPublished(prisma, who, text)).map((a) => a.title);
    expect(await titles(emp, "I forgot my password again")).toEqual(["Reset a forgotten password"]);
    expect(await titles(emp, "vpn keeps dropping, and I forgot my password")).toHaveLength(2);
    expect(await titles(agent, "password")).toEqual(expect.arrayContaining(["Reset a forgotten password", "Agent runbook for passwords"]));
    expect(await titles(emp, "the and for you")).toEqual([]);
    expect(await titles(emp, "!!! ??? '")).toEqual([]);
    expect((await suggestPublished(prisma, emp, "password vpn", 1))).toHaveLength(1);
  });
  it("toSuggestQuery keeps only letters and digits, drops filler and short words, caps the length", () => {
    expect(toSuggestQuery("I forgot my password!")).toBe("forgot:* | password:*");
    expect(toSuggestQuery("a | b & ! ( ' ) :*")).toBeNull();
    expect(toSuggestQuery("x'; DROP TABLE users; --")?.includes(";")).toBe(false);
    expect(toSuggestQuery(Array.from({ length: 30 }, (_, i) => `word${i}`).join(" "))!.split(" | ")).toHaveLength(8);
  });
});

describe("editing and versions", () => {
  it("each text change keeps a version; other changes do not; the audit trail never copies the text", async () => {
    const agent = await W.actor("agent");
    const a = await createArticle(deps, agent, { title: "First title", body: "SECRET-BODY-1", audience: "employees" });
    expect(await updateArticle(deps, agent, a.id, { version: 1, title: "Second title" })).toEqual({ id: a.id, version: 2 });
    expect(await updateArticle(deps, agent, a.id, { version: 2, audience: "agents" })).toEqual({ id: a.id, version: 2 }); // no new version for metadata
    expect(await updateArticle(deps, agent, a.id, { version: 2, body: "SECRET-BODY-3" })).toEqual({ id: a.id, version: 3 });
    const d = await getForAuthors(prisma, agent, a.id);
    expect(d.versions.map((v) => [v.version, v.title])).toEqual([[3, "Second title"], [2, "Second title"], [1, "First title"]]);
    const bodies = (await prisma.knowledgeArticleVersion.findMany({ where: { articleId: a.id }, orderBy: { version: "asc" } })).map((v) => v.body);
    expect(bodies).toEqual(["SECRET-BODY-1", "SECRET-BODY-1", "SECRET-BODY-3"]);
    const audit = JSON.stringify((await prisma.auditLog.findMany({ where: { entityType: "kb_article" } })).map((r) => r.changes));
    expect(audit).not.toContain("SECRET-BODY");
    expect(await prisma.auditLog.count({ where: { action: "kb.update", entityId: a.id } })).toBe(3);
    expect((await fail(updateArticle(deps, agent, a.id, { version: 3 }))).status).toBe(400);
    expect((await fail(updateArticle(deps, agent, a.id, { version: 3, title: "Second title" }))).status).toBe(400); // no change
  });

  it("two people saving from the same version: one wins, the other gets a 409 and nothing is lost", async () => {
    const a1 = await W.actor("agent"), a2 = await W.actor("agent");
    const art = await createArticle(deps, a1, { title: "Shared article", body: "start", audience: "employees" });
    const results = await Promise.allSettled([updateArticle(deps, a1, art.id, { version: 1, body: "from one" }), updateArticle(deps, a2, art.id, { version: 1, body: "from two" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect(await prisma.knowledgeArticleVersion.count({ where: { articleId: art.id } })).toBe(2);
    expect((await prisma.knowledgeArticle.findUniqueOrThrow({ where: { id: art.id } })).currentVersion).toBe(2);
    expect((await fail(changeArticleStatus(deps, a2, art.id, { version: 1, to: "in_review" }))).code).toBe("STALE_VERSION");
  });

  it("slugs are unique with a numeric suffix, categories must be active, unknown ids are 404", async () => {
    const agent = await W.actor("agent");
    const one = await createArticle(deps, agent, { title: "Same title", body: "a", audience: "employees" });
    const two = await createArticle(deps, agent, { title: "Same title", body: "b", audience: "employees" });
    expect([one.slug, two.slug]).toEqual(["same-title", "same-title-2"]);
    const off = await prisma.category.create({ data: { name: "Old", active: false } });
    expect((await fail(createArticle(deps, agent, { title: "With category", body: "a", audience: "employees", categoryId: off.id }))).code).toBe("CATEGORY_INVALID");
    expect((await fail(updateArticle(deps, agent, "00000000-0000-0000-0000-000000000000", { version: 1, body: "x" }))).status).toBe(404);
    expect((await fail(getForAuthors(prisma, agent, "00000000-0000-0000-0000-000000000000"))).status).toBe(404);
    for (const bad of ["1", "../x", "'; --", "x".repeat(300)]) {
      expect((await fail(getForAuthors(prisma, agent, bad))).status, bad).toBe(404);
      expect((await fail(updateArticle(deps, agent, bad, { version: 1, body: "x" }))).status, bad).toBe(404);
      expect((await fail(changeArticleStatus(deps, agent, bad, { version: 1, to: "in_review" }))).status, bad).toBe(404);
    }
  });

  it("input limits and strictness", () => {
    expect(ArticleCreate.safeParse({ title: "ab", body: "x" }).success).toBe(false);
    expect(ArticleCreate.safeParse({ title: "Fine title", body: "x".repeat(50_001) }).success).toBe(false);
    expect(ArticleCreate.safeParse({ title: "Fine title", body: "x", status: "published" }).success).toBe(false);
    expect(ArticleCreate.safeParse({ title: "Fine title", body: "x", authorEmployeeId: "x" }).success).toBe(false);
    expect(ArticleUpdate.safeParse({ title: "Fine title" }).success).toBe(false); // version required
    expect(ArticleStatus.safeParse({ version: 1, to: "deleted" }).success).toBe(false);
  });
});
