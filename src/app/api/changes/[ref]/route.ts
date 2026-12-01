import { ChangeUpdate, getChange, updateChange } from "@/modules/changes/service";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { assertChangesEnabled } from "@/platform/http/featureFlags";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireActor, requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withApi(async (_req, ctx) => {
  assertChangesEnabled();
  const actor = await requireActor("change.view");
  return ok(await getChange(prisma, actor, String(ctx.params.ref), { policy: { agentsViewAllTickets: loadConfig().AGENTS_VIEW_ALL_TICKETS } }));
});
export const PATCH = withApi(async (req, ctx) => {
  assertChangesEnabled();
  const actor = await requireMutator("changes/ref:PATCH", "change.create");
  return ok(await updateChange({ db: prisma }, actor, String(ctx.params.ref), ChangeUpdate.parse(await readJson(req)), ctx.requestId));
});
