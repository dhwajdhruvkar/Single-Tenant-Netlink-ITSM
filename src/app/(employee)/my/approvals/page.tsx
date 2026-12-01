import { redirect } from "next/navigation";
import { listMyApprovals } from "@/modules/approvals/service";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { PageHeader } from "@/ui/primitives";
import { ApprovalCards } from "@/ui/approvals/ApprovalCards";

export const dynamic = "force-dynamic";

// Requests from the people you manage that need your approval. Every signed-in person can have some, so there is no role check: the list
// is simply the approvals addressed to you.
export default async function ApprovalsPage() {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/my/approvals");
  const approvals = await listMyApprovals(prisma, actor);
  return (
    <AppShell>
      <PageHeader title="Approvals" description="Requests from your team that need your decision." />
      <ApprovalCards approvals={approvals} />
    </AppShell>
  );
}
