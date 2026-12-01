import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { writeAudit } from "@/modules/audit/auditWriter";
import type { Actor } from "@/modules/identity/actor";
import { can } from "@/modules/identity/permissions";
import { isGuid } from "@/modules/identity/claims";
import { toPrefixQuery } from "@/modules/tickets/list";
import { ConflictError, ForbiddenError, NotFoundError, StaleVersionError, UnprocessableError, ValidationError } from "@/platform/errors";

// Knowledge base (Release 2, 15.1). Defaults, all [OPEN] until IT confirms the review process:
//  - articles are PLAIN TEXT (nothing is interpreted as markup, so an article cannot inject script or links);
//  - agents write drafts and submit them for review; managers and admins publish, archive, restore, and edit live articles;
//  - audience is "employees" (everyone signed in) or "agents" (agent and above only; to anybody else such an article does not exist);
//  - search is Postgres full-text ('simple' configuration, prefix match on the last words), not embeddings.

export const MAX_TITLE = 200;
export const MAX_BODY = 50_000;
const RESERVED_SLUGS = new Set(["manage", "suggest", "new", "search"]);
export type Status = "draft" | "in_review" | "published" | "archived";

const fields = {
  title: z.string().trim().min(3).max(MAX_TITLE),
  body: z.string().trim().min(1).max(MAX_BODY),
  audience: z.enum(["employees", "agents"]),
  categoryId: z.string().uuid().nullable(),
};
export const ArticleCreate = z.object({ ...fields, audience: fields.audience.default("employees"), categoryId: fields.categoryId.optional() }).strict();
export const ArticleUpdate = z.object({ version: z.number().int().min(1), title: fields.title.optional(), body: fields.body.optional(), audience: fields.audience.optional(), categoryId: fields.categoryId.optional() }).strict();
export const ArticleStatus = z.object({ version: z.number().int().min(1), to: z.enum(["draft", "in_review", "published", "archived"]) }).strict();

/** Allowed moves and the permission each needs. */
const TRANSITIONS: Record<string, "kb.write" | "kb.publish"> = {
  "draft>in_review": "kb.write", "in_review>draft": "kb.write",
  "draft>published": "kb.publish", "in_review>published": "kb.publish", "published>archived": "kb.publish", "archived>draft": "kb.publish",
};

export function slugify(title: string): string {
  const base = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");
  const slug = base || "article";
  return RESERVED_SLUGS.has(slug) ? `${slug}-article` : slug;
}

export interface Deps { db: PrismaClient; audit?: typeof writeAudit }
type Db = Pick<PrismaClient, "knowledgeArticle" | "knowledgeArticleVersion" | "$queryRaw">;

export interface ArticleSummary { id: string; slug: string; title: string; excerpt: string; audience: string; status: Status; categoryName: string | null; updatedAt: string }
export interface ArticleDetail extends ArticleSummary { body: string; version: number; authorName: string; publishedAt: string | null; categoryId: string | null }

const excerptOf = (body: string) => { const t = body.replace(/\s+/g, " ").trim(); return t.length > 160 ? `${t.slice(0, 157)}...` : t; };
const sel = { id: true, slug: true, title: true, body: true, audience: true, status: true, currentVersion: true, publishedAt: true, updatedAt: true, categoryId: true, category: { select: { name: true } }, author: { select: { displayName: true } } } as const;
type Row = Prisma.KnowledgeArticleGetPayload<{ select: typeof sel }>;
const summary = (r: Row): ArticleSummary => ({ id: r.id, slug: r.slug, title: r.title, excerpt: excerptOf(r.body), audience: r.audience, status: r.status, categoryName: r.category?.name ?? null, updatedAt: r.updatedAt.toISOString() });
const detail = (r: Row): ArticleDetail => ({ ...summary(r), body: r.body, version: r.currentVersion, authorName: r.author.displayName, publishedAt: r.publishedAt?.toISOString() ?? null, categoryId: r.categoryId });

/** Which audiences this person may read. */
const audiencesFor = (actor: Actor): ("employees" | "agents")[] => (can(actor.role, "ticket.view.queue") ? ["employees", "agents"] : ["employees"]);

// ---------- reading (everybody signed in) ----------

export async function searchPublished(db: Db, actor: Actor, q: string, limit = 20): Promise<ArticleSummary[]> {
  const tsq = toPrefixQuery(q);
  if (!tsq) return [];
  const ids = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM "KnowledgeArticle"
    WHERE status = 'published' AND audience IN (${Prisma.join(audiencesFor(actor).map((a) => Prisma.sql`${a}::"KbAudience"`))}) AND search @@ to_tsquery('simple', ${tsq})
    ORDER BY ts_rank(search, to_tsquery('simple', ${tsq})) DESC, title ASC
    LIMIT ${Math.min(Math.max(limit, 1), 50)}`);
  if (ids.length === 0) return [];
  const rows = await db.knowledgeArticle.findMany({ where: { id: { in: ids.map((r) => r.id) } }, select: sel });
  const order = new Map(ids.map((r, i) => [r.id, i]));
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map(summary);
}

const STOP = new Set("the and for with not you your can cant cannot have has had this that from are was were when what how why who does did doesnt dont its into out but all any our they them his her she him get got".split(" "));

/** For "these articles might help": a sentence is turned into an OR of its significant words (3+ letters, no filler), best match first. */
export function toSuggestQuery(text: string): string | null {
  const words = (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !STOP.has(w));
  const unique = [...new Set(words)].slice(0, 8);
  return unique.length ? unique.map((w) => `${w}:*`).join(" | ") : null;
}

export async function suggestPublished(db: Db, actor: Actor, text: string, limit = 3): Promise<ArticleSummary[]> {
  const tsq = toSuggestQuery(text);
  if (!tsq) return [];
  const ids = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM "KnowledgeArticle"
    WHERE status = 'published' AND audience IN (${Prisma.join(audiencesFor(actor).map((a) => Prisma.sql`${a}::"KbAudience"`))}) AND search @@ to_tsquery('simple', ${tsq})
    ORDER BY ts_rank(search, to_tsquery('simple', ${tsq})) DESC, title ASC
    LIMIT ${Math.min(Math.max(limit, 1), 5)}`);
  if (ids.length === 0) return [];
  const rows = await db.knowledgeArticle.findMany({ where: { id: { in: ids.map((r) => r.id) } }, select: sel });
  const order = new Map(ids.map((r, i) => [r.id, i]));
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map(summary);
}

export async function listPublished(db: Db, actor: Actor, page = 1, pageSize = 25): Promise<{ data: ArticleSummary[]; total: number }> {
  const where = { status: "published" as const, audience: { in: audiencesFor(actor) } };
  const [rows, total] = await Promise.all([
    db.knowledgeArticle.findMany({ where, orderBy: [{ title: "asc" }], skip: (Math.max(page, 1) - 1) * pageSize, take: pageSize, select: sel }),
    db.knowledgeArticle.count({ where }),
  ]);
  return { data: rows.map(summary), total };
}

/** A published article by slug, or 404 (also for an agents-only article asked for by someone else, and for drafts). */
export async function getPublishedBySlug(db: Db, actor: Actor, slug: string): Promise<ArticleDetail> {
  const r = await db.knowledgeArticle.findFirst({ where: { slug, status: "published", audience: { in: audiencesFor(actor) } }, select: sel });
  if (!r) throw new NotFoundError();
  return detail(r);
}

// ---------- authoring (agents and above) ----------

function needWrite(actor: Actor) { if (!can(actor.role, "kb.write")) throw new ForbiddenError(); }
/** A malformed id is a missing article, not a database error. */
const needId = (id: string) => { if (!isGuid(id)) throw new NotFoundError(); };

export async function listForAuthors(db: Db, actor: Actor, opts: { status?: Status; q?: string } = {}): Promise<ArticleSummary[]> {
  needWrite(actor);
  const tsq = opts.q ? toPrefixQuery(opts.q) : null;
  const ids = tsq ? (await db.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM "KnowledgeArticle" WHERE search @@ to_tsquery('simple', ${tsq}) LIMIT 200`)).map((r) => r.id) : null;
  const rows = await db.knowledgeArticle.findMany({ where: { ...(opts.status ? { status: opts.status } : {}), ...(ids ? { id: { in: ids } } : {}) }, orderBy: [{ updatedAt: "desc" }], take: 200, select: sel });
  return rows.map(summary);
}

export async function getForAuthors(db: Db, actor: Actor, id: string) {
  needWrite(actor);
  needId(id);
  const r = await db.knowledgeArticle.findUnique({ where: { id }, select: sel });
  if (!r) throw new NotFoundError();
  const versions = await db.knowledgeArticleVersion.findMany({ where: { articleId: id }, orderBy: { version: "desc" }, select: { version: true, title: true, createdAt: true, editedBy: { select: { displayName: true } } } });
  return { ...detail(r), versions: versions.map((v) => ({ version: v.version, title: v.title, createdAt: v.createdAt.toISOString(), editedBy: v.editedBy.displayName })) };
}

async function checkCategory(tx: Prisma.TransactionClient, categoryId: string | null | undefined) {
  if (!categoryId) return;
  if (!(await tx.category.findFirst({ where: { id: categoryId, active: true }, select: { id: true } }))) throw new UnprocessableError("CATEGORY_INVALID", "That category is not available.");
}

export async function createArticle(deps: Deps, actor: Actor, input: z.infer<typeof ArticleCreate>, requestId?: string): Promise<{ id: string; slug: string }> {
  needWrite(actor);
  const audit = deps.audit ?? writeAudit;
  const base = slugify(input.title);
  for (let attempt = 0; attempt < 20; attempt++) {
    const slug = attempt === 0 ? base : `${base}-${attempt + 1}`;
    try {
      return await deps.db.$transaction(async (tx) => {
        await checkCategory(tx, input.categoryId);
        const a = await tx.knowledgeArticle.create({ data: { slug, title: input.title, body: input.body, audience: input.audience, categoryId: input.categoryId ?? null, authorEmployeeId: actor.employeeId } });
        await tx.knowledgeArticleVersion.create({ data: { articleId: a.id, version: 1, title: a.title, body: a.body, editedById: actor.employeeId } });
        await audit(tx, { action: "kb.create", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "kb_article", entityId: a.id, requestId, changes: { title: a.title, audience: a.audience } });
        return { id: a.id, slug: a.slug };
      });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") continue; // slug taken: try the next suffix
      throw e;
    }
  }
  throw new ConflictError("Could not find a free address for this title. Change the title slightly.");
}

export async function updateArticle(deps: Deps, actor: Actor, id: string, input: z.infer<typeof ArticleUpdate>, requestId?: string): Promise<{ id: string; version: number }> {
  needWrite(actor);
  const audit = deps.audit ?? writeAudit;
  needId(id);
  const { version, ...patch } = input;
  if (Object.keys(patch).length === 0) throw new ValidationError("Nothing to change.");
  return deps.db.$transaction(async (tx) => {
    const a = await tx.knowledgeArticle.findUnique({ where: { id } });
    if (!a) throw new NotFoundError();
    // Live (and retired) articles are edited by whoever may publish; drafts and articles in review by any author.
    if ((a.status === "published" || a.status === "archived") && !can(actor.role, "kb.publish")) throw new ForbiddenError();
    if (a.currentVersion !== version) throw new StaleVersionError("This article was changed by someone else. Reload it and try again.");
    await checkCategory(tx, patch.categoryId);
    const changed: Record<string, [unknown, unknown]> = {};
    for (const k of ["title", "body", "audience", "categoryId"] as const) if (patch[k] !== undefined && patch[k] !== a[k]) changed[k] = k === "body" ? ["(changed)", "(changed)"] : [a[k], patch[k]];
    if (Object.keys(changed).length === 0) throw new ValidationError("Nothing to change.");
    const textChanged = "title" in changed || "body" in changed;
    const next = textChanged ? a.currentVersion + 1 : a.currentVersion;
    // The version check in WHERE makes this safe even if two requests pass the read above together.
    const r = await tx.knowledgeArticle.updateMany({ where: { id, currentVersion: a.currentVersion }, data: { ...patch, currentVersion: next } });
    if (r.count !== 1) throw new StaleVersionError("This article was changed by someone else. Reload it and try again.");
    if (textChanged) await tx.knowledgeArticleVersion.create({ data: { articleId: id, version: next, title: patch.title ?? a.title, body: patch.body ?? a.body, editedById: actor.employeeId } });
    await audit(tx, { action: "kb.update", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "kb_article", entityId: id, requestId, changes: changed });
    return { id, version: next };
  });
}

export async function changeArticleStatus(deps: Deps, actor: Actor, id: string, input: z.infer<typeof ArticleStatus>, requestId?: string): Promise<{ id: string; status: Status }> {
  needWrite(actor);
  needId(id);
  const audit = deps.audit ?? writeAudit;
  return deps.db.$transaction(async (tx) => {
    const a = await tx.knowledgeArticle.findUnique({ where: { id } });
    if (!a) throw new NotFoundError();
    if (a.currentVersion !== input.version) throw new StaleVersionError("This article was changed by someone else. Reload it and try again.");
    const need = TRANSITIONS[`${a.status}>${input.to}`];
    if (!need) throw new UnprocessableError("KB_TRANSITION", `An article cannot go from ${a.status.replace("_", " ")} to ${input.to.replace("_", " ")}.`);
    if (!can(actor.role, need)) throw new ForbiddenError();
    const now = new Date();
    await tx.knowledgeArticle.update({ where: { id }, data: { status: input.to, ...(input.to === "published" && !a.publishedAt ? { publishedAt: now } : {}), archivedAt: input.to === "archived" ? now : null } });
    await audit(tx, { action: "kb.status", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "kb_article", entityId: id, requestId, changes: { status: [a.status, input.to] } });
    return { id, status: input.to };
  });
}
