import { ChangeDecision, decideChange } from "@/modules/changes/service";
import { prisma } from "@/platform/db/prisma";
import { assertChangesEnabled } from "@/platform/http/featureFlags";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// A CAB member's vote. Anyone without a pending vote on this change gets 404.
export const POST = withApi(async (req, ctx) => {
  assertChangesEnabled();
  const actor = await requireMutator("changes/ref/decide:POST", "change.view");
  return ok(await decideChange({ db: prisma }, actor, String(ctx.params.ref), ChangeDecision.parse(await readJson(req)), ctx.requestId));
});
