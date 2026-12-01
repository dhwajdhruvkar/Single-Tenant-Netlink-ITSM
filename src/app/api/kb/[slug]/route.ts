import { getPublishedBySlug } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { ok, withApi } from "@/platform/http/handler";
import { requireActor } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withApi(async (_req, ctx) => ok(await getPublishedBySlug(prisma, await requireActor(), String(ctx.params.slug))));
