import { redirect } from "next/navigation";
import { listCannedAdmin } from "@/modules/cannedResponses/service";
import { can } from "@/modules/identity/permissions";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { CannedAdmin } from "@/ui/admin/CannedAdmin";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";

export default async function CannedPage() {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/admin/canned-responses");
  if (!can(actor.role, "config.manage")) return <Forbidden />;
  const [responses, groups] = await Promise.all([listCannedAdmin(prisma, actor), prisma.assignmentGroup.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } })]);
  return <AppShell><PageHeader title="Canned responses" description="Reusable reply texts agents can insert into a reply and edit before sending." /><CannedAdmin responses={responses} groups={groups} /></AppShell>;
}
