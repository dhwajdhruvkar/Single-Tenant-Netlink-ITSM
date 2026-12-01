import { ArticleStatus, changeArticleStatus } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The permission needed depends on the move (submit for review: kb.write; publish/archive/restore: kb.publish), checked in the service.
export const POST = withApi(async (req, ctx) => {
  const actor = await requireMutator("kb/manage/id/status:POST", "kb.write");
  return ok(await changeArticleStatus({ db: prisma }, actor, String(ctx.params.id), ArticleStatus.parse(await readJson(req)), ctx.requestId));
});
