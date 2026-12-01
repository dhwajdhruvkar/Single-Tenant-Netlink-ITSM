import { NextResponse } from "next/server";
import { z } from "zod";
import { ChangeCreate, createChange, listChanges } from "@/modules/changes/service";
import { prisma } from "@/platform/db/prisma";
import { ValidationError } from "@/platform/errors";
import { assertChangesEnabled } from "@/platform/http/featureFlags";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireActor, requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Query = z.object({ status: z.enum(["draft", "submitted", "approved", "rejected", "scheduled", "implementing", "completed", "failed", "closed", "cancelled"]).optional(), q: z.string().trim().max(100).optional() });

export const GET = withApi(async (req) => {
  assertChangesEnabled();
  const actor = await requireActor("change.view");
  const q = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) throw new ValidationError(q.error.issues[0]?.message ?? "Invalid query");
  return ok(await listChanges(prisma, actor, q.data));
});
export const POST = withApi(async (req, ctx) => {
  assertChangesEnabled();
  const actor = await requireMutator("changes:POST", "change.create");
  return NextResponse.json({ data: await createChange({ db: prisma }, actor, ChangeCreate.parse(await readJson(req)), ctx.requestId) }, { status: 201 });
});
