import { ArticleUpdate, getForAuthors, updateArticle } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireActor, requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withApi(async (_req, ctx) => ok(await getForAuthors(prisma, await requireActor("kb.write"), String(ctx.params.id))));
export const PATCH = withApi(async (req, ctx) => {
  const actor = await requireMutator("kb/manage/id:PATCH", "kb.write");
  return ok(await updateArticle({ db: prisma }, actor, String(ctx.params.id), ArticleUpdate.parse(await readJson(req)), ctx.requestId));
});
