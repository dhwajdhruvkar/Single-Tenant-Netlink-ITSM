import { CabUpdate, listCab, setCab } from "@/modules/changes/service";
import { prisma } from "@/platform/db/prisma";
import { assertChangesEnabled } from "@/platform/http/featureFlags";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireActor, requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The change advisory board: who votes on normal and emergency changes (admin only).
export const GET = withApi(async () => {
  assertChangesEnabled();
  return ok(await listCab(prisma, await requireActor("config.manage")));
});
export const PUT = withApi(async (req, ctx) => {
  assertChangesEnabled();
  const actor = await requireMutator("admin/change-settings:PUT", "config.manage");
  return ok(await setCab({ db: prisma }, actor, CabUpdate.parse(await readJson(req)), ctx.requestId));
});
