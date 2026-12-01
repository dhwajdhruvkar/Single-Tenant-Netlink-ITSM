import { NextResponse } from "next/server";
import { CannedCreate, createCanned, listCannedAdmin } from "@/modules/cannedResponses/service";
import { prisma } from "@/platform/db/prisma";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireActor, requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withApi(async () => ok(await listCannedAdmin(prisma, await requireActor("config.manage"))));
export const POST = withApi(async (req, ctx) => {
  const actor = await requireMutator("admin/canned-responses:POST", "config.manage");
  const r = await createCanned({ db: prisma }, actor, CannedCreate.parse(await readJson(req)), ctx.requestId);
  return NextResponse.json({ data: r }, { status: 201 });
});
