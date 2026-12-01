import { CannedUpdate, updateCanned } from "@/modules/cannedResponses/service";
import { prisma } from "@/platform/db/prisma";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const PATCH = withApi(async (req, ctx) => {
  const actor = await requireMutator("admin/canned-responses/id:PATCH", "config.manage");
  return ok(await updateCanned({ db: prisma }, actor, String(ctx.params.id), CannedUpdate.parse(await readJson(req)), ctx.requestId));
});
