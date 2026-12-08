import Link from "next/link";
import { Inbox } from "lucide-react";
import type { TicketRowDTO } from "@/modules/tickets/list";
import { EmptyState } from "@/ui/ds/display";
import { PriorityBadge, StatusBadge } from "./badges";
import { SlaBadge } from "./SlaBadge";

export function TicketTable({ rows, basePath, showQueue }: { rows: TicketRowDTO[]; basePath: string; showQueue: boolean }) {
  if (rows.length === 0) return <EmptyState icon={<Inbox size={24} strokeWidth={1.6} />}title="No tickets match." description="Try another view, status or search term." />;
  return (
    <div className="table-scroll">
      <table className="data-table">
        <caption className="sr-only">Tickets</caption>
        <thead>
          <tr>
            <th scope="col">Ticket</th>
            <th scope="col">Subject</th>
            <th scope="col">Status</th>
            <th scope="col">Priority</th>
            {showQueue ? <th scope="col">Requester</th> : null}
            {showQueue ? <th scope="col">Group / assignee</th> : null}
            <th scope="col">SLA</th>
            <th scope="col">Opened</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td style={{ whiteSpace: "nowrap" }}><Link className="mono" style={{ fontWeight: 700, color: "var(--brand-600)", textDecoration: "none" }} href={`${basePath}/${r.reference}`}>{r.reference}</Link></td>
              <td style={{ fontWeight: 600, color: "var(--text)", minWidth: 220 }}>{r.subject}</td>
              <td><StatusBadge status={r.status} /></td>
              <td><PriorityBadge priority={r.priority} /></td>
              {showQueue ? <td>{r.requesterName}</td> : null}
              {showQueue ? <td><span>{r.assignmentGroup ?? "-"}</span><span className="muted"> / {r.assignee ?? "unassigned"}</span></td> : null}
              <td><SlaBadge level={r.sla} /></td>
              <td className="muted" style={{ whiteSpace: "nowrap" }}>{r.createdAt.slice(0, 10)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, totalPages, hrefFor }: { page: number; totalPages: number; hrefFor: (page: number) => string }) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="Pagination" style={{ marginTop: 14, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, fontSize: "0.82rem" }}>
      {page > 1 ? <Link className="btn btn-ghost" href={hrefFor(page - 1)}>Previous</Link> : <span className="btn btn-ghost" aria-disabled="true" style={{ opacity: 0.5 }}>Previous</span>}
      <span className="muted" style={{ padding: "0 4px", fontVariantNumeric: "tabular-nums" }}>Page {page} of {totalPages}</span>
      {page < totalPages ? <Link className="btn btn-ghost" href={hrefFor(page + 1)}>Next</Link> : <span className="btn btn-ghost" aria-disabled="true" style={{ opacity: 0.5 }}>Next</span>}
    </nav>
  );
}
