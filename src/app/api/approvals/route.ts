import { listMyApprovals } from "@/modules/approvals/service";
import { prisma } from "@/platform/db/prisma";
import { ok, withApi } from "@/platform/http/handler";
import { requireActor } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/approvals: the approvals addressed to the signed-in person (never anybody else's).
export const GET = withApi(async (req) => {
  const actor = await requireActor("approval.decide");
  const pendingOnly = new URL(req.url).searchParams.get("pending") === "1";
  return ok(await listMyApprovals(prisma, actor, { pendingOnly }));
});
