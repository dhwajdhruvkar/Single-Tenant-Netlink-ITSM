import { listCab } from "@/modules/changes/service";
import { prisma } from "@/platform/db/prisma";
import { AppShell } from "@/ui/AppShell";
import { CabAdmin } from "@/ui/changes/CabAdmin";
import { changesActor } from "@/ui/changes/guard";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";

export default async function CabPage() {
  const actor = await changesActor("/admin/changes", "config.manage");
  if (!actor) return <Forbidden />;
  return <AppShell><PageHeader title="Change advisory board" description="The people who vote on normal and emergency change requests." /><CabAdmin members={await listCab(prisma, actor)} /></AppShell>;
}
