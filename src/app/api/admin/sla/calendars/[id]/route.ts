import { CalendarUpdate, updateCalendar } from "@/modules/admin/sla";
import { prisma } from "@/platform/db/prisma";
import { ok, readJson, withApi } from "@/platform/http/handler";
import { requireMutator } from "@/platform/http/requireActor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const PATCH = withApi(async (req, ctx) => {
  const actor = await requireMutator("admin/sla/calendars/id:PATCH", "config.manage");
  return ok(await updateCalendar({ db: prisma }, actor, String(ctx.params.id), CalendarUpdate.parse(await readJson(req)), ctx.requestId));
});
