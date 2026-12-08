import Link from "next/link";
import { redirect } from "next/navigation";
import { loadConfig } from "@/platform/config/env";
import { can } from "@/modules/identity/permissions";
import { getPageActor } from "@/platform/http/pageActor";
import { checkLocalEnvironment, localOnlySettingsRequested } from "@/platform/localOnly";
import { AppShell } from "@/ui/AppShell";
import { Forbidden } from "@/ui/Forbidden";
import { Card, PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";

export default async function AdminHome() {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/admin");
  if (!can(actor.role, "config.manage")) return <Forbidden />;
  return (
    <AppShell>
      <PageHeader title="Administration" />
      <Card>
        <ul className="space-y-2 text-sm">
          <li><Link className="text-blue-700 underline" href="/admin/groups">Assignment groups and members</Link></li>
          <li><Link className="text-blue-700 underline" href="/admin/categories">Categories</Link></li>
          <li><Link className="text-blue-700 underline" href="/admin/sla">SLA policies and calendars</Link></li>
          <li><Link className="text-blue-700 underline" href="/admin/canned-responses">Canned responses</Link></li>
          {loadConfig().CHANGES_ENABLED ? <li><Link className="text-blue-700 underline" href="/admin/changes">Change advisory board</Link></li> : null}
          <li><Link className="text-blue-700 underline" href="/admin/reports">Reports and CSV export</Link></li>
          {localOnlySettingsRequested(loadConfig()) && checkLocalEnvironment().ok ? <li><Link className="text-blue-700 underline" href="/admin/local-demo">Local demo: captured e-mail and Teams posts</Link></li> : null}
        </ul>
      </Card>
    </AppShell>
  );
}
