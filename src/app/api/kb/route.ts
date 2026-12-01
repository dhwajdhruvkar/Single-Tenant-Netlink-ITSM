import { NextResponse } from "next/server";
import { z } from "zod";
import { listPublished, searchPublished } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { ValidationError } from "@/platform/errors";
import { withApi } from "@/platform/http/handler";
import { requireActor } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Query = z.object({ q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) });

// GET /api/kb?q=&page=  published articles this person may read (employees: employee articles; agents: also agent articles)
export const GET = withApi(async (req) => {
  const actor = await requireActor();
  const q = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) throw new ValidationError(q.error.issues[0]?.message ?? "Invalid query");
  // same flat { data, ... } shape as GET /api/tickets
  if (q.data.q) return NextResponse.json({ data: await searchPublished(prisma, actor, q.data.q) });
  return NextResponse.json(await listPublished(prisma, actor, q.data.page));
});
