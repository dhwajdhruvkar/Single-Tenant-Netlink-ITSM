import { z } from "zod";
import { suggestPublished } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { ValidationError } from "@/platform/errors";
import { ok, withApi } from "@/platform/http/handler";
import { requireActor } from "@/platform/http/requireActor";
import { dbRateLimiter, enforceRateLimit } from "@/platform/rateLimit/dbRateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Query = z.object({ q: z.string().trim().min(3).max(200) });

// GET /api/kb/suggest?q=<what the person has typed as the subject>: up to three published articles that might answer it.
export const GET = withApi(async (req) => {
  const actor = await requireActor();
  await enforceRateLimit(dbRateLimiter(prisma), { key: `kb.suggest:${actor.employeeId}`, limit: 60, windowSeconds: 60 });
  const q = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) throw new ValidationError(q.error.issues[0]?.message ?? "Invalid query");
  const hits = await suggestPublished(prisma, actor, q.data.q, 3);
  return ok(hits.map((a) => ({ slug: a.slug, title: a.title, excerpt: a.excerpt })));
});
