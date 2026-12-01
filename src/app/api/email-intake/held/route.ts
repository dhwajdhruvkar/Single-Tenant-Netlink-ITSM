import { listHeld } from "@/modules/intake/service";
import { prisma } from "@/platform/db/prisma";
import { ok, withApi } from "@/platform/http/handler";
import { requireActor } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/email-intake/held: e-mails that could not be matched to an employee and wait for an agent.
export const GET = withApi(async () => ok(await listHeld(prisma, await requireActor("ticket.create.assisted"))));
