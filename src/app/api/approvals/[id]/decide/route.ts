import { ApprovalDecision, decideApproval } from "@/modules/approvals/service";
import { prisma } from "@/platform/db/prisma";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// POST /api/approvals/<id>/decide { decision: "approved" | "rejected", comment? }. Only the named approver; anyone else gets 404.
export const POST = withApi(async (req, ctx) => {
  const actor = await requireMutator("approvals/id/decide:POST", "approval.decide");
  return ok(await decideApproval({ db: prisma }, actor, String(ctx.params.id), ApprovalDecision.parse(await readJson(req)), ctx.requestId));
});
