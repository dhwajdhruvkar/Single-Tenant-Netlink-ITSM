import Link from "next/link";
import { listChanges, type ChangeStatus } from "@/modules/changes/service";
import { prisma } from "@/platform/db/prisma";
import { AppShell } from "@/ui/AppShell";
import { changesActor, STATUS_STYLE } from "@/ui/changes/guard";
import { Forbidden } from "@/ui/Forbidden";
import { Card, PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";
const STATUSES: ChangeStatus[] = ["draft", "submitted", "approved", "rejected", "scheduled", "implementing", "completed", "failed", "closed", "cancelled"];
const when = (iso: string | null) => (iso ? iso.replace("T", " ").slice(0, 16) + " UTC" : "not planned");

export default async function ChangesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await changesActor("/desk/changes");
  if (!actor) return <Forbidden />;
  const sp = await searchParams;
  const status = STATUSES.find((s) => s === sp.status);
  const changes = await listChanges(prisma, actor, { status, q: sp.q });
  return (
    <AppShell>
      <PageHeader title="Change requests" description="Planned changes to IT services, and what the change advisory board has decided." />
      <p className="mb-3 flex gap-4 text-sm"><Link href="/desk/changes/new" className="font-medium text-link hover:underline">Raise a change</Link><Link href="/desk/changes/calendar" className="font-medium text-link hover:underline">Change calendar</Link></p>
      <form method="get" role="search" className="mb-3 flex flex-wrap items-end gap-2">
        <div><label htmlFor="c-q" className="field-label">Search</label><input id="c-q" name="q" defaultValue={sp.q ?? ""} maxLength={100} placeholder="Reference or title" className="input w-auto" /></div>
        <div><label htmlFor="c-s" className="field-label">Status</label><select id="c-s" name="status" defaultValue={status ?? ""} className="input w-auto"><option value="">Any</option>{STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
        <button type="submit" className="btn btn-ghost">Apply</button>
      </form>
      <Card>
        {changes.length === 0 ? <p className="text-sm text-muted">No change requests.</p> : (
          <table className="data-table">
            <caption className="sr-only">Change requests</caption>
            <thead><tr><th scope="col">Change</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col">Risk</th><th scope="col">Planned start</th><th scope="col">Owner</th></tr></thead>
            <tbody>{changes.map((c) => (
              <tr key={c.id} className="border-b border-line">
                <th scope="row" className="px-2 py-1 font-normal"><Link href={`/desk/changes/${c.reference}`} className="font-medium text-link hover:underline">{c.reference}</Link> {c.title}</th>
                <td>{c.type}</td><td><span className={`rounded px-1.5 py-0.5 text-xs ${STATUS_STYLE[c.status]}`}>{c.status}</span></td>
                <td>{c.risk}</td><td>{when(c.plannedStart)}</td><td>{c.owner ?? "–"}</td>
              </tr>))}</tbody>
          </table>
        )}
      </Card>
    </AppShell>
  );
}
