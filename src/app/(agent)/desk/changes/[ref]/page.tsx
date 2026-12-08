import Link from "next/link";
import { notFound } from "next/navigation";
import { getChange } from "@/modules/changes/service";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { NotFoundError } from "@/platform/errors";
import { AppShell } from "@/ui/AppShell";
import { ChangeActions } from "@/ui/changes/ChangeActions";
import { ChangeForm } from "@/ui/changes/ChangeForm";
import { changesActor, STATUS_STYLE } from "@/ui/changes/guard";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";
const when = (iso: string | null) => (iso ? iso.replace("T", " ").slice(0, 16) + " UTC" : "Not set");
const local = (iso: string | null) => (iso ? iso.slice(0, 16) : "");
const Text = ({ title, text }: { title: string; text: string | null }) => (text ? <section className="mt-4"><h2 className="section-title" style={{ margin: "0 0 8px" }}>{title}</h2><p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{text}</p></section> : null);

export default async function ChangePage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const actor = await changesActor(`/desk/changes/${ref}`);
  if (!actor) return <Forbidden />;
  let c;
  try { c = await getChange(prisma, actor, ref, { policy: { agentsViewAllTickets: loadConfig().AGENTS_VIEW_ALL_TICKETS } }); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  return (
    <AppShell>
      <PageHeader title={`${c.reference}: ${c.title}`} description={`${c.type} change · risk ${c.risk} · impact ${c.impact} · requested by ${c.requestedBy}`} />
      <p className="mb-3 flex items-center gap-3 text-sm"><Link href="/desk/changes" className="font-medium text-link hover:underline">All changes</Link><span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[c.status]}`}>{c.status}</span></p>
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div>
          {c.actions.canEdit ? (
            <ChangeForm reference={c.reference} version={c.version} initial={{ type: c.type, risk: c.risk, impact: c.impact, title: c.title, description: c.description, implementationPlan: c.implementationPlan ?? "", backoutPlan: c.backoutPlan ?? "", testPlan: c.testPlan ?? "", plannedStart: local(c.plannedStart), plannedEnd: local(c.plannedEnd) }} />
          ) : (
            <article>
              <Text title="What is changing and why" text={c.description} />
              <Text title="Implementation plan" text={c.implementationPlan} />
              <Text title="Back-out plan" text={c.backoutPlan} />
              <Text title="Test plan" text={c.testPlan} />
            </article>
          )}
        </div>
        <aside className="space-y-4">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-1 text-sm">
            <dt className="text-muted">Owner</dt><dd>{c.owner?.displayName ?? "None"}</dd>
            <dt className="text-muted">Group</dt><dd>{c.group?.name ?? "None"}</dd>
            <dt className="text-muted">Planned</dt><dd>{when(c.plannedStart)} to {when(c.plannedEnd)}</dd>
            <dt className="text-muted">Actual</dt><dd>{when(c.actualStart)} to {when(c.actualEnd)}</dd>
          </dl>
          <ChangeActions reference={c.reference} version={c.version} moves={c.actions.moves} myPendingApprovalId={c.actions.myPendingApprovalId} canLink={c.actions.canLink} tickets={c.tickets.map((t) => ({ reference: t.reference, subject: t.subject }))} />
          <section aria-label="Approvals">
            <h2 className="section-title" style={{ margin: "0 0 8px" }}>CAB votes</h2>
            <ul className="mt-1 text-sm">{c.approvals.length === 0 ? <li className="text-muted">No vote has been requested.</li> : c.approvals.map((a, i) => <li key={i}>{a.approver}: {a.state}{a.comment ? ` — “${a.comment}”` : ""}</li>)}</ul>
          </section>
          <section aria-label="History">
            <h2 className="section-title" style={{ margin: "0 0 8px" }}>History</h2>
            <ul className="mt-1 text-xs text-ink-2">{c.history.map((h, i) => <li key={i}>{h.at.slice(0, 16).replace("T", " ")} UTC · {h.action.replace("change.", "")}</li>)}</ul>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
