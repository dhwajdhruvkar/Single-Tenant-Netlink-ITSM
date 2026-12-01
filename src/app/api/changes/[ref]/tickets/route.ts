import { z } from "zod";
import { ChangeTicketLinkInput, linkTicket, unlinkTicket } from "@/modules/changes/service";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { ValidationError } from "@/platform/errors";
import { assertChangesEnabled } from "@/platform/http/featureFlags";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const policy = () => ({ agentsViewAllTickets: loadConfig().AGENTS_VIEW_ALL_TICKETS });

export const POST = withApi(async (req, ctx) => {
  assertChangesEnabled();
  const actor = await requireMutator("changes/ref/tickets:POST", "change.create");
  const body = ChangeTicketLinkInput.parse(await readJson(req));
  return ok(await linkTicket({ db: prisma }, actor, String(ctx.params.ref), body.ticketReference, { policy: policy(), requestId: ctx.requestId }));
});
export const DELETE = withApi(async (req, ctx) => {
  assertChangesEnabled();
  const actor = await requireMutator("changes/ref/tickets:DELETE", "change.create");
  const q = z.object({ ticketReference: z.string().regex(/^[A-Z]{3}\d{7}$/) }).safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) throw new ValidationError("Use a ticket reference like INC0000042.");
  return ok(await unlinkTicket({ db: prisma }, actor, String(ctx.params.ref), q.data.ticketReference, { policy: policy(), requestId: ctx.requestId }));
});
