import Link from "next/link";
import { calendarStart, changeCalendar } from "@/modules/changes/service";
import { prisma } from "@/platform/db/prisma";
import { AppShell } from "@/ui/AppShell";
import { changesActor, STATUS_STYLE } from "@/ui/changes/guard";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";
const DAY = 86_400_000;
const hm = (iso: string) => iso.slice(11, 16);

export default async function ChangeCalendar({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await changesActor("/desk/changes/calendar");
  if (!actor) return <Forbidden />;
  const sp = await searchParams;
  const from = calendarStart(sp.from, new Date());
  const to = new Date(from.getTime() + 28 * DAY);
  const items = await changeCalendar(prisma, actor, from, to);
  const byDay = new Map<string, typeof items>();
  for (const c of items) { const k = (c.plannedStart ?? "").slice(0, 10); byDay.set(k, [...(byDay.get(k) ?? []), c]); }
  const prev = new Date(from.getTime() - 28 * DAY).toISOString().slice(0, 10), next = to.toISOString().slice(0, 10);
  return (
    <AppShell>
      <PageHeader title="Change calendar" description={`${from.toISOString().slice(0, 10)} to ${new Date(to.getTime() - DAY).toISOString().slice(0, 10)} (UTC). Overlapping windows are flagged; nothing is blocked.`} />
      <p className="mb-3 flex gap-4 text-sm"><Link href="/desk/changes" className="font-medium text-link hover:underline">All changes</Link><Link href={`/desk/changes/calendar?from=${prev}`} className="font-medium text-link hover:underline">Earlier</Link><Link href={`/desk/changes/calendar?from=${next}`} className="font-medium text-link hover:underline">Later</Link></p>
      {items.length === 0 ? <p className="text-sm text-muted">No planned changes in this period.</p> : (
        <ol className="space-y-4">
          {[...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, list]) => (
            <li key={day}>
              <h2 className="section-title" style={{ margin: "0 0 8px" }}>{day}</h2>
              <ul className="mt-1 space-y-1">
                {list.map((c) => (
                  <li key={c.reference} className="rounded-md border border-line bg-surface p-2 text-sm">
                    <Link href={`/desk/changes/${c.reference}`} className="font-medium text-link hover:underline">{c.reference}</Link> {c.title}
                    <span className="ml-2 text-xs text-muted">{hm(c.plannedStart!)}-{hm(c.plannedEnd!)} · {c.type} · risk {c.risk}</span>
                    <span className={`ml-2 rounded px-1.5 py-0.5 text-xs ${STATUS_STYLE[c.status]}`}>{c.tentative ? "tentative (awaiting approval)" : c.status}</span>
                    {c.conflictsWith.length > 0 ? <span role="note" className="ml-2 rounded bg-danger-bg px-1.5 py-0.5 text-xs text-danger-fg">Overlaps {c.conflictsWith.join(", ")}</span> : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </AppShell>
  );
}
