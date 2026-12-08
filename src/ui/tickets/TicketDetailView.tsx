import type { ReactNode } from "react";
import { FileText, History, MessagesSquare, Paperclip, SlidersHorizontal } from "lucide-react";
import type { TicketDetailDTO } from "@/modules/tickets/detail";
import { Avatar, PanelHeader } from "@/ui/ds/display";
import { Notice } from "@/ui/primitives";
import { PriorityBadge, StatusBadge } from "./badges";
import { SlaBadge } from "./SlaBadge";

const when = (iso: string | null) => (iso ? iso.replace("T", " ").slice(0, 16) + " UTC" : "Not set");
const label = (s: string) => s.replace(/_/g, " ");
const APPROVAL_TEXT: Record<string, string> = { pending: "waiting for", approved: "approved by", rejected: "rejected by", cancelled: "withdrawn (was with)" };
const ICON = { size: 16, strokeWidth: 1.9 } as const;

function eventText(e: TicketDetailDTO["events"][number]): string {
  switch (e.type) {
    case "created": return "Ticket created";
    case "status_changed": return `Status: ${label(e.from ?? "")} → ${label(e.to ?? "")}`;
    case "reopened": return "Ticket reopened";
    case "assigned": return e.to ? "Assigned" : "Unassigned";
    case "group_changed": return "Group changed";
    case "priority_changed": return `Priority: ${(e.from ?? "").toUpperCase()} → ${(e.to ?? "").toUpperCase()}`;
    case "category_changed": return "Category changed";
    case "type_changed": return `Type: ${label(e.from ?? "")} → ${label(e.to ?? "")}`;
    case "message_added": return "Reply added";
    case "internal_note_added": return "Internal note added";
    case "archived": return "Archived";
    case "approval_requested": return "Approval requested";
    case "approval_decided": return `Approval ${e.to ?? "decided"}`;
    case "approval_skipped": return "Approval not needed (no manager on record)";
    default: return label(e.type);
  }
}

function Prop({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 9.5rem) minmax(0, 1fr)", gap: 10, padding: "0.42rem 0", borderBottom: "1px solid var(--border)", fontSize: "0.84rem" }}>
      <dt className="muted" style={{ fontWeight: 500 }}>{k}</dt>
      <dd style={{ margin: 0, color: "var(--text)", fontWeight: 500, overflowWrap: "anywhere" }}>{children}</dd>
    </div>
  );
}

/**
 * Ticket page in the Netlink Support layout: header, then the conversation column and a properties rail. It renders only what the server
 * put in the DTO, which already excludes anything the viewer may not see. `children` go under the conversation (the reply box); `aside`
 * goes in the rail (the actions the viewer may take).
 */
export function TicketDetailView({ ticket, created, children, aside }: { ticket: TicketDetailDTO; created: boolean; children?: ReactNode; aside?: ReactNode }) {
  return (
    <article>
      {created ? <div style={{ marginBottom: 14 }}><Notice tone="success" role="status">Ticket {ticket.reference} was created.</Notice></div> : null}
      <header style={{ marginBottom: 18, paddingTop: 4 }}>
        <div className="muted" style={{ fontSize: "0.78rem", fontWeight: 600, marginBottom: 6 }}>
          <span className="mono">{ticket.reference}</span> · {label(ticket.type)} · opened {when(ticket.createdAt)}
        </div>
        <h1 className="page-title" style={{ margin: 0, fontSize: "clamp(1.35rem, 2.4vw, 1.7rem)" }}>{ticket.reference}: {ticket.subject}</h1>
        <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <span className="badge" style={{ background: "var(--surface-2)", borderColor: "var(--border)", color: "var(--text-secondary)" }}>
            <StatusBadge status={ticket.status} />{ticket.holdReason ? <span className="muted">({label(ticket.holdReason)})</span> : null}
          </span>
          <PriorityBadge priority={ticket.priority} />
          {ticket.priorityOverridden ? <span className="badge" style={{ background: "var(--neutral-bg)", color: "var(--neutral-fg)", borderColor: "var(--neutral-border)" }}>priority overridden</span> : null}
          <SlaBadge level={ticket.sla.level} />
        </div>
      </header>

      <div className="grid-2col" style={{ alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          <section className="panel" style={{ padding: "1.1rem 1.2rem" }}>
            <PanelHeader title="Description" icon={<FileText {...ICON} />} />
            <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: "0.9rem", lineHeight: 1.6, color: "var(--text-secondary)", overflowWrap: "anywhere" }}>{ticket.description}</p>
            {ticket.resolutionNotes ? (
              <div className="note-surface" style={{ marginTop: 14, padding: "0.75rem 0.9rem", borderRadius: "var(--r-md)" }}>
                <h2 className="label" style={{ margin: "0 0 4px" }}>Resolution</h2>
                <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: "0.86rem", color: "var(--text)" }}>{ticket.resolutionNotes}</p>
              </div>
            ) : null}
            {ticket.attachments.length > 0 ? (
              <div style={{ marginTop: 14 }}>
                <h2 className="label" style={{ margin: "0 0 6px" }}>Attachments</h2>
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {ticket.attachments.map((a) => (
                    <li key={a.id}>
                      <a className="pill-filter" href={`/api/attachments/${a.id}`} download style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}>
                        <Paperclip size={13} strokeWidth={2} aria-hidden />{a.fileName} <span className="muted">({Math.max(1, Math.round(a.sizeBytes / 1024))} KB)</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          <section className="panel" style={{ padding: "1.1rem 1.2rem" }} aria-labelledby="conv-h">
            <PanelHeader title={<span id="conv-h">Conversation</span>} icon={<MessagesSquare {...ICON} />} />
            {ticket.messages.length === 0 ? <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>No messages yet.</p> : (
              <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
                {ticket.messages.map((m) => {
                  const internal = m.visibility === "internal";
                  return (
                    <li key={m.id} style={{ display: "flex", gap: 10 }}>
                      <Avatar name={m.authorName ?? "System"} size={30} />
                      <div style={{ flex: 1, minWidth: 0, border: `1px solid ${internal ? "var(--note-border)" : "var(--border)"}`, background: internal ? "var(--note-bg)" : "var(--surface-2)", borderRadius: "var(--r-lg)", padding: "0.65rem 0.85rem" }}>
                        <p style={{ margin: 0, fontSize: "0.74rem", color: "var(--muted)" }}>
                          <strong style={{ color: "var(--text)", fontWeight: 650 }}>{m.authorName ?? "System"}</strong> · {when(m.createdAt)}
                          {internal ? <span className="badge" style={{ marginLeft: 8, background: "var(--warning-bg)", color: "var(--warning-fg)", borderColor: "var(--warning-border)", fontSize: "0.64rem" }}>Internal note</span> : null}
                        </p>
                        {m.removed ? <p className="muted" style={{ margin: "4px 0 0", fontStyle: "italic", fontSize: "0.86rem" }}>This message was removed.</p> : <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", fontSize: "0.88rem", lineHeight: 1.55, color: "var(--text)", overflowWrap: "anywhere" }}>{m.body}</p>}
                        {m.attachments.length > 0 ? (
                          <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {m.attachments.map((a) => <li key={a.id}><a className="chip-link" href={`/api/attachments/${a.id}`} download><Paperclip size={12} strokeWidth={2} aria-hidden /> {a.fileName}</a></li>)}
                          </ul>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            {children ? <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)" }}>{children}</div> : null}
          </section>

          <section className="panel" style={{ padding: "1.1rem 1.2rem" }}>
            <PanelHeader title="History" icon={<History {...ICON} />} />
            <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              {ticket.events.map((e) => (
                <li key={e.id} style={{ display: "flex", gap: 10, alignItems: "baseline", fontSize: "0.78rem" }}>
                  <span aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: "var(--border-strong)", flexShrink: 0, transform: "translateY(-1px)" }} />
                  <span style={{ color: "var(--text-secondary)" }}>
                    <strong style={{ fontWeight: 600, color: "var(--text)" }}>{eventText(e)}</strong>{e.note ? ` (${e.note})` : ""}
                    <span className="muted"> · {e.actorName ?? "System"} · {when(e.at)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          <section className="panel" style={{ padding: "1.1rem 1.2rem" }}>
            <PanelHeader title="Details" icon={<SlidersHorizontal {...ICON} />} />
            <dl style={{ margin: "-0.42rem 0 0" }}>
              <Prop k="Requester">{ticket.requester.name}{ticket.requester.department ? `, ${ticket.requester.department}` : ""}</Prop>
              <Prop k="Created by">{ticket.createdBy.name}</Prop>
              <Prop k="Type · channel">{label(ticket.type)} · {label(ticket.channel)}</Prop>
              <Prop k="Category">{ticket.category?.name ?? "None"}</Prop>
              <Prop k="Group">{ticket.assignmentGroup?.name ?? "Not assigned"}</Prop>
              <Prop k="Assignee">{ticket.assignee?.name ?? "Not assigned"}</Prop>
              <Prop k="First response due">{when(ticket.responseDueAt)}</Prop>
              <Prop k="Resolution due">{when(ticket.resolveDueAt)}</Prop>
              {ticket.approval ? (
                <Prop k="Approval">
                  {APPROVAL_TEXT[ticket.approval.state] ?? ticket.approval.state} {ticket.approval.approverName}
                  {ticket.approval.decidedAt && ticket.approval.state !== "cancelled" ? ` on ${when(ticket.approval.decidedAt)}` : ""}
                  {ticket.approval.comment ? <span style={{ display: "block", color: "var(--text-secondary)" }}>&ldquo;{ticket.approval.comment}&rdquo;</span> : null}
                </Prop>
              ) : null}
              <Prop k="Opened">{when(ticket.createdAt)}</Prop>
            </dl>
          </section>
          {aside}
        </div>
      </div>
    </article>
  );
}
