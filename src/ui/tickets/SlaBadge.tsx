import type { SlaLevel } from "@/modules/sla/status";

const LABEL: Record<SlaLevel, string> = { none: "No SLA", paused: "SLA paused", met: "Within SLA", on_track: "On track", at_risk: "At risk", breached: "Breached" };
const TONE: Record<SlaLevel, string> = { none: "neutral", paused: "neutral", met: "success", on_track: "info", at_risk: "warning", breached: "danger" };

/** Netlink Support SLA pill. Colour is never the only signal: the level is always spelled out. */
export function SlaBadge({ level }: { level: SlaLevel }) {
  const tone = TONE[level];
  const urgent = level === "at_risk" || level === "breached";
  return (
    <span className="badge" style={{ background: `var(--${tone}-bg)`, color: `var(--${tone}-fg)`, borderColor: `var(--${tone}-border)` }}>
      {urgent ? <span aria-hidden className="pulse-attn" style={{ width: 6, height: 6, borderRadius: 999, background: level === "breached" ? "var(--danger-solid)" : "var(--warning-solid)", flexShrink: 0 }} /> : null}
      {LABEL[level]}
    </span>
  );
}
