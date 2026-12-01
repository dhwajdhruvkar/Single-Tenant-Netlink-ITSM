import { resolveHeld, ResolveHeld } from "@/modules/intake/service";
import { prisma } from "@/platform/db/prisma";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";
import { getIntakeDeps } from "@/platform/intake";
import { loadConfig } from "@/platform/config/env";
import { getAttachmentDeps } from "@/platform/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// POST /api/email-intake/held/<id> { action: "create", requesterEmployeeId } | { action: "dismiss" }
export const POST = withApi(async (req, ctx) => {
  const actor = await requireMutator("email-intake/held/id:POST", "ticket.create.assisted");
  const intake = getIntakeDeps();
  let attachments;
  try { attachments = getAttachmentDeps(); } catch { attachments = undefined; }
  const deps = { db: prisma, mailbox: intake?.mailbox as never, attachments: intake ? attachments : undefined, approvals: { enabled: loadConfig().APPROVALS_ENABLED } };
  return ok(await resolveHeld(deps, actor, String(ctx.params.id), ResolveHeld.parse(await readJson(req)), ctx.requestId));
});
