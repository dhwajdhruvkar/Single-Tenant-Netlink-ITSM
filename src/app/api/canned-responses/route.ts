import { listCannedForActor } from "@/modules/cannedResponses/service";
import { prisma } from "@/platform/db/prisma";
import { ok, withApi } from "@/platform/http/handler";
import { requireActor } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/canned-responses: what the signed-in agent may insert into a reply.
export const GET = withApi(async () => ok(await listCannedForActor(prisma, await requireActor("canned.use"))));
