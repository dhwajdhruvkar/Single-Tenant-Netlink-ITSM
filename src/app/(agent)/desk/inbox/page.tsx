import { redirect } from "next/navigation";
import { listHeld } from "@/modules/intake/service";
import { can } from "@/modules/identity/permissions";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";
import { HeldMail } from "@/ui/intake/HeldMail";

export const dynamic = "force-dynamic";

export default async function HeldInbox() {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/desk/inbox");
  if (!can(actor.role, "ticket.create.assisted")) return <Forbidden />;
  return (
    <AppShell>
      <PageHeader title="E-mails waiting for review" description="Messages to the support mailbox that could not be matched to an employee. Nobody is created from an e-mail address: choose who the ticket is for, or dismiss the message. The text is erased once you decide." />
      <HeldMail items={await listHeld(prisma, actor)} />
    </AppShell>
  );
}
