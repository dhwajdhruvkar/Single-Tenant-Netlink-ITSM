import Link from "next/link";
import { redirect } from "next/navigation";
import { countHeld } from "@/modules/intake/service";
import { can } from "@/modules/identity/permissions";
import { listTickets, SORTABLE, VIEWS, type View } from "@/modules/tickets/list";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { Forbidden } from "@/ui/Forbidden";
import { Card, PageHeader } from "@/ui/primitives";
import { Pager, TicketTable } from "@/ui/tickets/TicketTable";
import { LivePoller } from "@/ui/tickets/useLivePolling";

export const dynamic = "force-dynamic";

const TABS: { view: View; label: string; needs?: "view.all" }[] = [
  { view: "assigned", label: "My tickets" },
  { view: "groups", label: "My groups" },
  { view: "unassigned", label: "Unassigned (triage)" },
  { view: "breaching", label: "Breaching soon" },
  { view: "all", label: "All tickets", needs: "view.all" },
];
const STATUSES = ["new", "assigned", "in_progress", "on_hold", "resolved", "closed", "cancelled"];

export default async function DeskPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/desk");
  const policy = { agentsViewAllTickets: loadConfig().AGENTS_VIEW_ALL_TICKETS };
  if (!can(actor.role, "ticket.view.queue", policy)) return <Forbidden />;

  const sp = await searchParams;
  const heldMail = can(actor.role, "ticket.create.assisted") ? await countHeld(prisma) : 0;
  const tabs = TABS.filter((t) => !t.needs || can(actor.role, "ticket.view.all", policy));
  const requested = (VIEWS as readonly string[]).includes(sp.view ?? "") ? (sp.view as View) : "assigned";
  const view = tabs.some((t) => t.view === requested) ? requested : "assigned";
  const page = Math.max(1, Number(sp.page) || 1);
  const sortBy = (SORTABLE as readonly string[]).includes(sp.sortBy ?? "") ? (sp.sortBy as (typeof SORTABLE)[number]) : "createdAt";

  const result = await listTickets(prisma, actor, {
    view, page, pageSize: 25, sortBy, sortDir: sp.sortDir === "asc" ? "asc" : "desc",
    status: sp.status && STATUSES.includes(sp.status) ? [sp.status] : undefined,
    priority: sp.priority && ["p1", "p2", "p3", "p4"].includes(sp.priority) ? [sp.priority] : undefined,
    q: sp.q?.slice(0, 100),
  }, { policy });

  const href = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const all: Record<string, string | number | undefined> = { ...sp, view, ...over };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== "") p.set(k, String(v));
    return `/desk?${p.toString()}`;
  };

  return (
    <AppShell>
      <LivePoller />
      <PageHeader title="Service desk" description="Work your queues: tickets assigned to you, your groups, triage and anything close to breaching."
        actions={<>
          {heldMail > 0 ? <Link href="/desk/inbox" className="btn btn-ghost" style={{ height: 38 }}>E-mails waiting for review ({heldMail})</Link> : null}
          {can(actor.role, "ticket.create.assisted") ? <Link href="/desk/tickets/new" className="btn btn-primary" style={{ height: 38 }}>Log a ticket for an employee</Link> : null}
        </>} />
      <QueueNav tabs={tabs} view={view} href={href} />
      <section className="panel" style={{ padding: "0.85rem 1rem", marginBottom: 14 }}>
        <form method="get" className="flex flex-wrap items-end gap-3" role="search">
          <input type="hidden" name="view" value={view} />
          <div style={{ flex: "1 1 220px" }}><label htmlFor="f-q" className="field-label">Search</label><input id="f-q" name="q" defaultValue={sp.q ?? ""} maxLength={100} className="input" placeholder="Reference or words" /></div>
          <div><label htmlFor="f-status" className="field-label">Status</label>
            <select id="f-status" name="status" defaultValue={sp.status ?? ""} className="select"><option value="">Any</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select></div>
          <div><label htmlFor="f-priority" className="field-label">Priority</label>
            <select id="f-priority" name="priority" defaultValue={sp.priority ?? ""} className="select"><option value="">Any</option>{["p1", "p2", "p3", "p4"].map((p) => <option key={p} value={p}>{p.toUpperCase()}</option>)}</select></div>
          <div><label htmlFor="f-sort" className="field-label">Sort</label>
            <select id="f-sort" name="sortBy" defaultValue={sortBy} className="select"><option value="createdAt">Newest</option><option value="priority">Priority</option><option value="resolveDueAt">Resolution due</option><option value="updatedAt">Last updated</option></select></div>
          <button type="submit" className="btn btn-ghost" style={{ height: 38 }}>Apply</button>
        </form>
      </section>
      <Card padded={false}><TicketTable rows={result.data} basePath="/desk/tickets" showQueue /></Card>
      <p className="muted" style={{ fontSize: "0.75rem", marginTop: 10 }}>{result.meta.total} ticket{result.meta.total === 1 ? "" : "s"}</p>
      <Pager page={result.meta.page} totalPages={result.meta.totalPages} hrefFor={(p) => href({ page: p })} />
    </AppShell>
  );
}

function QueueNav({ tabs, view, href }: { tabs: { view: View; label: string }[]; view: View; href: (over: Record<string, string | number | undefined>) => string }) {
  return (
    <nav aria-label="Queues" className="tab-row" style={{ marginBottom: 14 }}>
      {tabs.map((t) => (
        <Link key={t.view} href={href({ view: t.view, page: 1 })} aria-current={t.view === view ? "page" : undefined} className={`pill-filter${t.view === view ? " active" : ""}`}>{t.label}</Link>
      ))}
    </nav>
  );
}
