import Link from "next/link";
import { redirect } from "next/navigation";
import { Gauge, LayoutList, Plus } from "lucide-react";
import { countMyPending } from "@/modules/approvals/service";
import { can } from "@/modules/identity/permissions";
import { mySummary } from "@/modules/reporting/queries";
import { listTickets, type View } from "@/modules/tickets/list";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { PanelHeader, PieChart, StatCard, timeAgo } from "@/ui/ds/display";
import { PageHeader } from "@/ui/primitives";
import { PriorityBadge, StatusBadge } from "@/ui/tickets/badges";

export const dynamic = "force-dynamic";

function greeting(now: Date): string {
  const h = now.getUTCHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

// Personal overview in the Netlink Support home-dashboard layout. Links are role-aware; every page and API enforces the role again.
export default async function HomePage() {
  const actor = await getPageActor();
  if (!actor) redirect("/signin");
  const cfg = loadConfig();
  const policy = { agentsViewAllTickets: cfg.AGENTS_VIEW_ALL_TICKETS };
  const isAgent = can(actor.role, "ticket.view.queue", policy);

  const [employee, summary, recent, pendingApprovals] = await Promise.all([
    prisma.employee.findUnique({ where: { id: actor.employeeId }, select: { displayName: true, givenName: true } }),
    mySummary(prisma, actor),
    listTickets(prisma, actor, { view: "mine", page: 1, pageSize: 6, sortBy: "updatedAt", sortDir: "desc" }, { policy }),
    cfg.APPROVALS_ENABLED ? countMyPending(prisma, actor) : Promise.resolve(0),
  ]);
  const queueViews: { view: View; label: string; hint: string; tone: "brand" | "warning" | "danger" | "neutral" }[] = [
    { view: "assigned", label: "Assigned to me", hint: "Open tickets in your name", tone: "brand" },
    { view: "groups", label: "My groups", hint: "Open in your assignment groups", tone: "neutral" },
    { view: "unassigned", label: "Unassigned", hint: "Waiting for triage", tone: "warning" },
    { view: "breaching", label: "Breaching soon", hint: "Resolution due within 2 hours", tone: "danger" },
  ];
  const queues = isAgent
    ? await Promise.all(queueViews.map(async (q) => ({ ...q, total: (await listTickets(prisma, actor, { view: q.view, page: 1, pageSize: 1, sortBy: "createdAt", sortDir: "desc" }, { policy })).meta.total })))
    : [];

  const name = employee?.givenName || employee?.displayName.split(" ")[0] || "there";
  const pie = [
    { label: "Open", value: summary.open, color: "var(--info-solid)" },
    { label: "Waiting for you", value: summary.awaitingMyReply, color: "var(--warning-solid)" },
    { label: "Resolved, to confirm", value: summary.resolvedToConfirm, color: "var(--success-solid)" },
    { label: "Closed (30 days)", value: summary.closedLast30Days, color: "var(--muted-soft)" },
  ];
  const total = pie.reduce((s, p) => s + p.value, 0);

  return (
    <AppShell>
      <div style={{ maxWidth: isAgent ? undefined : 1080, margin: "0 auto" }}>
        <PageHeader
          title={`${greeting(new Date())}, ${name}`}
          description={isAgent ? "Here is your queue at a glance, and where your own requests stand." : "Here is where your requests stand. Need something new?"}
          actions={<>
            <Link href="/kb" className="btn btn-ghost" style={{ height: 38 }}>Help center</Link>
            <Link href="/my/tickets/new" className="btn btn-primary" style={{ height: 38 }}><Plus size={15} strokeWidth={2.25} aria-hidden />Raise a request</Link>
          </>}
        />

        {isAgent ? (
          <section aria-label="Your queues" className="grid-kpis stagger" style={{ gap: 14, marginBottom: 16 }}>
            {queues.map((q) => (
              <Link key={q.view} href={`/desk?view=${q.view}`} style={{ textDecoration: "none", color: "inherit" }}>
                <StatCard label={q.label} value={q.total} hint={q.hint} tone={q.total > 0 ? q.tone : "neutral"} />
              </Link>
            ))}
          </section>
        ) : null}

        <section aria-label="Your requests at a glance" className="grid-kpis stagger" style={{ gap: 14, marginBottom: 16 }}>
          <StatCard label="Open" value={summary.open} hint="Being worked on by IT" tone="info" />
          <StatCard label="Waiting for your reply" value={summary.awaitingMyReply} hint="IT needs something from you" tone={summary.awaitingMyReply > 0 ? "warning" : "neutral"} />
          <StatCard label="Resolved, please confirm" value={summary.resolvedToConfirm} hint="Confirm the fix or reopen" tone={summary.resolvedToConfirm > 0 ? "success" : "neutral"} />
          {cfg.APPROVALS_ENABLED ? (
            <Link href="/my/approvals" style={{ textDecoration: "none", color: "inherit" }}>
              <StatCard label="Approvals for you" value={pendingApprovals} hint="Requests from your team" tone={pendingApprovals > 0 ? "violet" : "neutral"} />
            </Link>
          ) : (
            <StatCard label="Closed in 30 days" value={summary.closedLast30Days} hint="Finished requests" />
          )}
        </section>

        <div className="req-grid">
          <section className="panel anim-fade-up" style={{ padding: "1.1rem 1.2rem" }}>
            <PanelHeader title="Your requests" icon={<Gauge size={16} strokeWidth={1.9} />} />
            {total === 0 ? (
              <p className="muted" style={{ fontSize: "0.85rem", margin: 0 }}>You haven&apos;t raised any requests yet.</p>
            ) : (
              <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap", justifyContent: "center" }}>
                <PieChart data={pie} size={140} stroke={18}>
                  <span style={{ fontSize: "1.5rem", fontWeight: 800, color: "var(--text)", lineHeight: 1 }}>{total}</span>
                  <span className="muted" style={{ fontSize: "0.68rem", fontWeight: 600 }}>total</span>
                </PieChart>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {pie.map((s) => (
                    <span key={s.label} style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: "0.8rem", fontWeight: 600, color: "var(--text-secondary)" }}>
                      <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: s.color, flexShrink: 0 }} />
                      {s.label}
                      <span className="muted" style={{ fontVariantNumeric: "tabular-nums" }}>{s.value}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="panel anim-fade-up" style={{ padding: "1.1rem 1.2rem" }}>
            <PanelHeader title="Recent activity" icon={<LayoutList size={16} strokeWidth={1.9} />}
              right={<Link href="/my/tickets" className="chip-link" style={{ fontSize: "0.82rem" }}>View all →</Link>} />
            {recent.data.length === 0 ? (
              <p className="muted" style={{ fontSize: "0.85rem", margin: 0 }}>Nothing to show yet.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {recent.data.map((t) => (
                  <Link key={t.id} href={`/my/tickets/${t.reference}`} className="recent-row"
                    style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 12, padding: "0.6rem 0.7rem", borderRadius: 10, border: "1px solid transparent", textDecoration: "none", color: "inherit" }}>
                    <StatusBadge status={t.status} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: "0.88rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text)" }}>{t.subject}</div>
                      <div className="muted" style={{ fontSize: "0.72rem", marginTop: 2 }}><span className="mono">{t.reference}</span> · {t.type.replace(/_/g, " ")} · {timeAgo(t.updatedAt)}</div>
                    </div>
                    <PriorityBadge priority={t.priority} />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
