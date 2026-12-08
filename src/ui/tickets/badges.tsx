// Ticket status and priority in the Netlink Support style: status is a coloured dot plus label (dense tables), priority a code pill.
// The labels always carry the meaning; colour is never the only signal.

const STATUS: Record<string, { label: string; color: string }> = {
  new: { label: "New", color: "var(--danger-solid)" },
  assigned: { label: "Assigned", color: "var(--info-solid)" },
  in_progress: { label: "In progress", color: "var(--info-solid)" },
  on_hold: { label: "On hold", color: "var(--warning-solid)" },
  resolved: { label: "Resolved", color: "var(--success-solid)" },
  closed: { label: "Closed", color: "var(--muted-soft)" },
  cancelled: { label: "Cancelled", color: "var(--muted-soft)" },
};

export function statusLabel(status: string): string {
  return STATUS[status]?.label ?? status.replace(/_/g, " ");
}

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status.replace(/_/g, " "), color: "var(--muted-soft)" };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.78rem", fontWeight: 600, color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
      <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: s.color, flexShrink: 0 }} />
      {s.label}
    </span>
  );
}

const PRIORITY: Record<string, { label: string; tone: string }> = {
  p1: { label: "critical", tone: "danger" },
  p2: { label: "high", tone: "reopen" },
  p3: { label: "medium", tone: "info" },
  p4: { label: "low", tone: "neutral" },
};

export function PriorityBadge({ priority }: { priority: string }) {
  const key = priority.toLowerCase();
  const p = PRIORITY[key] ?? { label: key, tone: "neutral" };
  return (
    <span className="badge" style={{ background: `var(--${p.tone}-bg)`, color: `var(--${p.tone}-fg)`, borderColor: `var(--${p.tone}-border)` }}>
      <strong style={{ fontWeight: 800, letterSpacing: "0.01em" }}>{key.toUpperCase()}</strong>
      <span aria-hidden style={{ opacity: 0.55 }}>·</span>
      {p.label}
    </span>
  );
}
