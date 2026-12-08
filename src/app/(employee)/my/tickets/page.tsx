import Link from "next/link";
import { redirect } from "next/navigation";
import { countMyPending } from "@/modules/approvals/service";
import { mySummary } from "@/modules/reporting/queries";
import { listTickets } from "@/modules/tickets/list";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { StatCard } from "@/ui/ds/display";
import { Card, PageHeader } from "@/ui/primitives";
import { Pager, TicketTable } from "@/ui/tickets/TicketTable";
import { LivePoller } from "@/ui/tickets/useLivePolling";

export const dynamic = "force-dynamic";
const STATUSES = ["new", "assigned", "in_progress", "on_hold", "resolved", "closed", "cancelled"];

export default async function MyTicketsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/my/tickets");
  const sp = await searchParams;
  const summary = await mySummary(prisma, actor);
  const waitingForMe = await countMyPending(prisma, actor);
  const page = Math.max(1, Number(sp.page) || 1);
  const result = await listTickets(prisma, actor, {
    view: "mine", page, pageSize: 25, sortBy: "createdAt", sortDir: "desc",
    status: sp.status && STATUSES.includes(sp.status) ? [sp.status] : undefined, q: sp.q?.slice(0, 100),
  }, { policy: { agentsViewAllTickets: loadConfig().AGENTS_VIEW_ALL_TICKETS } });
  const href = (p: number) => { const q = new URLSearchParams(); if (sp.status) q.set("status", sp.status); if (sp.q) q.set("q", sp.q); q.set("page", String(p)); return `/my/tickets?${q}`; };

  return (
    <AppShell>
      <LivePoller />
      <PageHeader title="My tickets" description="Every request you have raised and where each one stands."
        actions={<>
          <Link href="/kb" className="btn btn-ghost" style={{ height: 38 }}>Knowledge base</Link>
          <Link href="/my/tickets/new" className="btn btn-primary" style={{ height: 38 }}>Create a new ticket</Link>
        </>} />
      <section className="grid-kpis stagger" style={{ gap: 14, marginBottom: 16 }} aria-label="Your tickets at a glance">
        {[["Open", summary.open], ["Waiting for your reply", summary.awaitingMyReply], ["Resolved, please confirm", summary.resolvedToConfirm], ["Closed in the last 30 days", summary.closedLast30Days]].map(([k, v]) => (
          <StatCard key={k} label={String(k)} value={v} />
        ))}
      </section>
      <p className="mb-3"><Link href="/my/tickets/new" className="text-sm font-medium text-link hover:underline">Create a new ticket</Link> <span aria-hidden="true">·</span> <Link href="/kb" className="text-sm font-medium text-link hover:underline">Knowledge base</Link>{waitingForMe > 0 ? <> <span aria-hidden="true">·</span> <Link href="/my/approvals" className="text-sm font-medium font-medium text-link hover:underline">Approvals waiting for you ({waitingForMe})</Link></> : null}</p>
      <section className="panel" style={{ padding: "0.85rem 1rem", marginBottom: 14 }}>
      <form method="get" className="flex flex-wrap items-end gap-3" role="search">
        <div style={{ flex: "1 1 240px" }}><label htmlFor="m-q" className="field-label">Search</label><input id="m-q" name="q" defaultValue={sp.q ?? ""} maxLength={100} className="input" placeholder="Reference or words" /></div>
        <div><label htmlFor="m-status" className="field-label">Status</label>
          <select id="m-status" name="status" defaultValue={sp.status ?? ""} className="input w-auto"><option value="">Any</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select></div>
        <button type="submit" className="btn btn-ghost" style={{ height: 38 }}>Apply</button>
      </form>
      </section>
      <Card padded={false}><TicketTable rows={result.data} basePath="/my/tickets" showQueue={false} /></Card>
      <Pager page={result.meta.page} totalPages={result.meta.totalPages} hrefFor={href} />
    </AppShell>
  );
}
