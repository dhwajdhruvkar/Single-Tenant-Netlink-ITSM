import { NextResponse } from "next/server";
import { z } from "zod";
import { ArticleCreate, createArticle, listForAuthors } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { ValidationError } from "@/platform/errors";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireActor, requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Query = z.object({ status: z.enum(["draft", "in_review", "published", "archived"]).optional(), q: z.string().trim().max(100).optional() });

export const GET = withApi(async (req) => {
  const actor = await requireActor("kb.write");
  const q = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) throw new ValidationError(q.error.issues[0]?.message ?? "Invalid query");
  return ok(await listForAuthors(prisma, actor, q.data));
});
export const POST = withApi(async (req, ctx) => {
  const actor = await requireMutator("kb/manage:POST", "kb.write");
  return NextResponse.json({ data: await createArticle({ db: prisma }, actor, ArticleCreate.parse(await readJson(req)), ctx.requestId) }, { status: 201 });
});
