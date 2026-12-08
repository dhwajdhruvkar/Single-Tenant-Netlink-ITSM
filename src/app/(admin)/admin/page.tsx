import Link from "next/link";
import { redirect } from "next/navigation";
import { ChartColumn, FlaskConical, MessageSquare, ShieldCheck, Tags, Timer, Users } from "lucide-react";
import type { ReactNode } from "react";
import { loadConfig } from "@/platform/config/env";
import { can } from "@/modules/identity/permissions";
import { getPageActor } from "@/platform/http/pageActor";
import { checkLocalEnvironment, localOnlySettingsRequested } from "@/platform/localOnly";
import { AppShell } from "@/ui/AppShell";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";

const ICON = { size: 18, strokeWidth: 1.75 } as const;

function AreaCard({ href, title, body, icon }: { href: string; title: string; body: string; icon: ReactNode }) {
  return (
    <Link href={href} className="panel hover-lift" style={{ display: "flex", gap: 12, padding: "1rem 1.1rem", textDecoration: "none", color: "inherit" }}>
      <span aria-hidden style={{ width: 36, height: 36, borderRadius: "var(--r-md)", background: "var(--brand-50)", color: "var(--brand-700)", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{icon}</span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontWeight: 700, fontSize: "0.92rem", color: "var(--text)", letterSpacing: "-0.01em" }}>{title}</span>
        <span className="muted" style={{ display: "block", fontSize: "0.8rem", marginTop: 3, lineHeight: 1.45 }}>{body}</span>
      </span>
    </Link>
  );
}

export default async function AdminHome() {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/admin");
  if (!can(actor.role, "config.manage")) return <Forbidden />;
  const cfg = loadConfig();
  return (
    <AppShell>
      <PageHeader title="Administration" description="Configuration for the service desk." />
      <nav aria-label="Administration areas" className="grid-kpis stagger" style={{ gap: 14 }}>
        <AreaCard href="/admin/groups" title="Assignment groups and members" body="Who works which queue, and the Teams channel each group posts to." icon={<Users {...ICON} />} />
        <AreaCard href="/admin/categories" title="Categories" body="What people can ask for, where it routes and whether it needs approval." icon={<Tags {...ICON} />} />
        <AreaCard href="/admin/sla" title="SLA policies and calendars" body="Response and resolution targets, business hours and holidays." icon={<Timer {...ICON} />} />
        <AreaCard href="/admin/canned-responses" title="Canned responses" body="Reusable replies agents can insert and edit before sending." icon={<MessageSquare {...ICON} />} />
        {cfg.CHANGES_ENABLED ? <AreaCard href="/admin/changes" title="Change advisory board" body="Who votes on change requests." icon={<ShieldCheck {...ICON} />} /> : null}
        <AreaCard href="/admin/reports" title="Reports and CSV export" body="Volumes, SLA performance and exports across every group." icon={<ChartColumn {...ICON} />} />
        {localOnlySettingsRequested(cfg) && checkLocalEnvironment().ok ? <AreaCard href="/admin/local-demo" title="Local demo: captured e-mail and Teams posts" body="What the system would have sent, captured on this computer only." icon={<FlaskConical {...ICON} />} /> : null}
      </nav>
    </AppShell>
  );
}
