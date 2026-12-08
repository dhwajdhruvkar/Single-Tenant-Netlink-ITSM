import type { ReactNode } from "react";
import { InfoHint, type HintSide } from "./InfoHint";

// Presentation helpers adapted from Netlink Support's ui.tsx / PanelHeader.tsx (allow-listed, FEATURE_REUSE_MATRIX.md). Hook-free, so
// server components can use them. Ticket-specific badges live in src/ui/tickets/badges.tsx because the ITSM domain values differ.

export { InfoHint, type HintSide };

export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "reopen" | "violet" | "pink" | "brand";

export function toneStyle(tone: Tone): { background: string; color: string; borderColor: string } {
  if (tone === "brand") return { background: "var(--brand-50)", color: "var(--brand-700)", borderColor: "var(--brand-100)" };
  return { background: `var(--${tone}-bg)`, color: `var(--${tone}-fg)`, borderColor: `var(--${tone}-border)` };
}

/** Rounded status pill using the token tones. */
export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className="badge" style={toneStyle(tone)} title={title}>
      {children}
    </span>
  );
}

/** Wraps a label with an optional trailing InfoHint, keeping the two aligned. */
export function LabelWithHint({ children, info, side = "top", size = 13, nested = false }: {
  children: ReactNode; info?: string; side?: HintSide; size?: number; nested?: boolean;
}) {
  if (!info) return <>{children}</>;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, minWidth: 0 }}>
      {children}
      <InfoHint text={info} side={side} size={size} nested={nested} />
    </span>
  );
}

/** Header strip at the top of a `.panel` padded 1.1rem 1.2rem. */
export function PanelHeader({ title, icon, right, info }: { title: ReactNode; icon?: ReactNode; right?: ReactNode; info?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, margin: "-1.1rem -1.2rem 14px", padding: "0.8rem 1.2rem", borderBottom: "1px solid var(--border)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        {icon ? <span style={{ color: "var(--muted)", display: "inline-flex" }}>{icon}</span> : null}
        <h2 style={{ fontSize: "0.95rem", fontWeight: 700, margin: 0, letterSpacing: "-0.01em" }}>
          <LabelWithHint info={info}>{title}</LabelWithHint>
        </h2>
      </div>
      {right}
    </div>
  );
}

/** Human duration, e.g. 95 -> "1h 35m". */
export function formatDuration(mins: number): string {
  const abs = Math.abs(mins);
  const sign = mins < 0 ? "-" : "";
  if (abs < 60) return `${sign}${Math.round(abs)}m`;
  const h = Math.floor(abs / 60);
  const m = Math.round(abs % 60);
  if (h < 24) return `${sign}${h}h${m ? ` ${m}m` : ""}`;
  const d = Math.floor(h / 24);
  return `${sign}${d}d${h % 24 ? ` ${h % 24}h` : ""}`;
}

export function timeAgo(iso: string | Date, now: number = Date.now()): string {
  const diff = now - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** SVG donut ring with centred content. `value` is 0..1. */
export function Donut({ value, size = 128, stroke = 14, color = "var(--brand-600)", track = "var(--surface-3)", children }: {
  value: number; size?: number; stroke?: number; color?: string; track?: string; children?: ReactNode;
}) {
  const clamped = Math.max(0, Math.min(1, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${(c * clamped).toFixed(2)} ${c.toFixed(2)}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: "stroke-dasharray 600ms var(--ease-out)" }} />
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
        {children}
      </div>
    </div>
  );
}

/** Multi-segment donut for distributions. */
export function PieChart({ data, size = 132, stroke = 16, track = "var(--surface-3)", children }: {
  data: { label: string; value: number; color: string }[]; size?: number; stroke?: number; track?: string; children?: ReactNode;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const segments = data.reduce<{ offset: number; items: ReactNode[] }>((acc, d, i) => {
    if (d.value <= 0 || total === 0) return acc;
    const len = (d.value / total) * c;
    acc.items.push(
      <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={d.color} strokeWidth={stroke}
        strokeDasharray={`${len.toFixed(2)} ${(c - len).toFixed(2)}`} strokeDashoffset={(-acc.offset).toFixed(2)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: "stroke-dasharray 600ms var(--ease-out)" }} />,
    );
    return { offset: acc.offset + len, items: acc.items };
  }, { offset: 0, items: [] });
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        {segments.items}
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
        {children}
      </div>
    </div>
  );
}

const AVATAR_TONES = [
  { bg: "var(--brand-100)", fg: "var(--brand-700)" },
  { bg: "var(--violet-bg)", fg: "var(--violet-fg)" },
  { bg: "var(--success-bg)", fg: "var(--success-fg)" },
  { bg: "var(--warning-bg)", fg: "var(--warning-fg)" },
  { bg: "var(--pink-bg)", fg: "var(--pink-fg)" },
  { bg: "var(--info-bg)", fg: "var(--info-fg)" },
];

/** Initials avatar with a stable tone derived from the name. */
export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("");
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  const tone = AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
  return (
    <span aria-hidden style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: size, height: size, borderRadius: 999, background: tone.bg, color: tone.fg, fontSize: size * 0.38, fontWeight: 750, letterSpacing: "0.02em", flexShrink: 0, userSelect: "none" }}>
      {initials || "?"}
    </span>
  );
}

/** Empty-state placeholder (Netlink Support EmptyState); server-safe, so the icon is passed as an element. */
export function EmptyState({ icon, title, description, action, headingLevel }: { icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode; headingLevel?: 1 | 2 | 3 }) {
  const Title = headingLevel ? (`h${headingLevel}` as const) : "div";
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", padding: "3rem 1.5rem", gap: "0.7rem" }}>
      {icon ? (
        <span aria-hidden style={{ width: 52, height: 52, borderRadius: "var(--r-xl)", display: "inline-flex", alignItems: "center", justifyContent: "center", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--muted)", marginBottom: 2 }}>
          {icon}
        </span>
      ) : null}
      <Title style={{ fontSize: "var(--fs-lg)", fontWeight: 600, color: "var(--text)", letterSpacing: "-0.01em", margin: 0 }}>{title}</Title>
      {description ? <div className="muted" style={{ fontSize: "var(--fs-body)", maxWidth: 390, lineHeight: 1.5 }}>{description}</div> : null}
      {action ? <div style={{ marginTop: 4 }}>{action}</div> : null}
    </div>
  );
}

/** KPI tile in the Netlink Support home-dashboard style. */
export function StatCard({ label, value, hint, tone, info }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone; info?: string }) {
  const color = !tone || tone === "neutral" ? "var(--text)" : tone === "brand" ? "var(--brand-600)" : `var(--${tone}-fg)`;
  return (
    <div className="panel" style={{ padding: "1.05rem 1.15rem", minHeight: 96 }}>
      <div style={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--muted)" }}>
        <LabelWithHint info={info} size={11}>{label}</LabelWithHint>
      </div>
      <div style={{ fontSize: "1.7rem", fontWeight: 800, letterSpacing: "-0.03em", marginTop: 6, color, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      {hint ? <div className="muted" style={{ fontSize: "0.75rem", marginTop: 6 }}>{hint}</div> : null}
    </div>
  );
}
