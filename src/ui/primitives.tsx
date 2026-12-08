import type { ButtonHTMLAttributes, ReactNode } from "react";

// Thin wrappers over the Netlink Support design-system classes in globals.css (.btn, .panel, .page-title). Pages may also use the classes
// directly.

type ButtonVariant = "primary" | "ghost" | "danger";

export function Button({ className = "", variant = "primary", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button className={`btn btn-${variant} ${className}`.trim()} {...props} />;
}

export function Card({ children, className = "", padded = true }: { children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={`panel ${className}`.trim()} style={padded ? { padding: "1.1rem 1.2rem" } : { overflow: "hidden" }}>
      {children}
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <section style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 18, paddingTop: 4 }}>
      <div style={{ minWidth: 0 }}>
        <h1 className="page-title" style={{ margin: 0, fontSize: "clamp(1.55rem, 2.6vw, 1.9rem)" }}>{title}</h1>
        {description ? <p className="muted" style={{ fontSize: "0.9rem", margin: "6px 0 0" }}>{description}</p> : null}
      </div>
      {actions ? <div style={{ display: "flex", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>{actions}</div> : null}
    </section>
  );
}

/** Inline notice (info / success / warning / danger) in the token tones. */
export function Notice({ tone = "info", children, role }: { tone?: "info" | "success" | "warning" | "danger"; children: ReactNode; role?: "status" | "alert" }) {
  return (
    <div role={role} style={{ background: `var(--${tone}-bg)`, color: `var(--${tone}-fg)`, border: `1px solid var(--${tone}-border)`, borderRadius: "var(--r-md)", padding: "0.65rem 0.85rem", fontSize: "0.85rem", lineHeight: 1.5 }}>
      {children}
    </div>
  );
}
