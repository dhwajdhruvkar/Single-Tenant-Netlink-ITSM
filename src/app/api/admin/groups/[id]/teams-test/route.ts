import { sendTeamsTest } from "@/modules/notifications/teamsTest";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { ok, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";
import { teamsDeps } from "@/platform/teams";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// POST /api/admin/groups/<id>/teams-test: posts a harmless test card to the group's Teams channel. No body.
export const POST = withApi(async (_req, ctx) => {
  const actor = await requireMutator("admin/groups/id/teams-test:POST", "config.manage", 10);
  return ok(await sendTeamsTest({ db: prisma, teams: teamsDeps(), appBaseUrl: loadConfig().APP_BASE_URL }, actor, String(ctx.params.id), ctx.requestId));
});
