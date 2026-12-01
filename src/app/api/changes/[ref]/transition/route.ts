import { ChangeTransition, transitionChange } from "@/modules/changes/service";
import { prisma } from "@/platform/db/prisma";
import { assertChangesEnabled } from "@/platform/http/featureFlags";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = withApi(async (req, ctx) => {
  assertChangesEnabled();
  const actor = await requireMutator("changes/ref/transition:POST", "change.create");
  return ok(await transitionChange({ db: prisma }, actor, String(ctx.params.ref), ChangeTransition.parse(await readJson(req)), ctx.requestId));
});
