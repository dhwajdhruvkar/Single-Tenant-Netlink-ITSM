"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { timeAgo } from "@/ui/ds/display";

interface Item { id: string; title: string; body: string; link: string | null; read: boolean; createdAt: string }

export const BELL_POLL_MS = 60_000;

/**
 * Top-bar bell (Netlink Support layout): unread count on the icon and a drop-down of the latest notifications, polling every 60 s while
 * the tab is visible. It renders nothing when the user is not signed in (the API answers 401), so it is safe in the shared shell.
 */
export function NotificationBell({ pollMs = BELL_POLL_MS }: { pollMs?: number }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications?limit=10");
      if (!mounted.current) return;
      if (res.status === 401) return setItems(null);
      if (!res.ok) return setFailed(true);
      const body = (await res.json()) as { data: Item[]; meta: { unread: number } };
      setItems(body.data);
      setUnread(body.meta.unread);
      setFailed(false);
    } catch {
      if (mounted.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const first = setTimeout(() => void load(), 0); // not synchronously inside the effect
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const id = setInterval(tick, pollMs);
    document.addEventListener("visibilitychange", tick);
    return () => { mounted.current = false; clearTimeout(first); clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [load, pollMs]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function markRead(body: Record<string, unknown>) {
    await fetch("/api/notifications/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
    void load();
  }

  if (items === null) return null;
  return (
    <div style={{ position: "relative" }}>
      {open ? (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 39 }} aria-hidden />
          <div role="region" aria-label="Notifications" className="menu-pop"
            style={{ position: "fixed", top: 64, right: 12, width: "min(360px, calc(100vw - 24px))", maxHeight: "min(440px, 70vh)", overflow: "auto", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "var(--r-lg)", boxShadow: "var(--shadow-lg)", padding: 6, zIndex: 40 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "0.45rem 0.55rem 0.35rem" }}>
              <h2 className="label" style={{ margin: 0 }}>Notifications</h2>
              {unread > 0 ? (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <span className="badge" style={{ background: "var(--brand-50)", color: "var(--brand-700)", borderColor: "var(--brand-100)", fontSize: "0.64rem" }}>{unread} new</span>
                  <button type="button" className="chip-link" style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: "0.74rem" }} onClick={() => markRead({ all: true })}>Mark all read</button>
                </span>
              ) : null}
            </div>
            {failed ? <p role="alert" style={{ margin: "0 0.55rem 6px", fontSize: "0.74rem", color: "var(--danger-fg)" }}>Could not refresh. Showing the last known list.</p> : null}
            {items.length === 0 ? (
              <div style={{ padding: "1.2rem 0.55rem", textAlign: "center" }}>
                <div aria-hidden style={{ width: 40, height: 40, borderRadius: 12, background: "var(--success-bg)", color: "var(--success-fg)", display: "inline-flex", alignItems: "center", justifyContent: "center", marginBottom: 8 }}>
                  <CheckCheck size={18} strokeWidth={1.9} aria-hidden />
                </div>
                <p className="muted" style={{ fontSize: "0.8rem", margin: 0 }}>No notifications.</p>
              </div>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {items.map((n) => (
                  <li key={n.id} className={`notif-row${n.read ? "" : " unread"}`} style={{ position: "relative", display: "flex", gap: 10, padding: "0.55rem", borderRadius: "var(--r-md)", marginBottom: 2 }}>
                    <span aria-hidden style={{ width: 30, height: 30, borderRadius: 8, flexShrink: 0, background: n.read ? "var(--surface-3)" : "var(--brand-100)", color: n.read ? "var(--muted)" : "var(--brand-700)", display: "inline-flex", alignItems: "center", justifyContent: "center", marginTop: 2 }}>
                      <Bell size={14} strokeWidth={1.9} aria-hidden />
                    </span>
                    <span style={{ minWidth: 0, flex: 1, display: "block" }}>
                      {n.link ? (
                        <Link href={n.link} className="notif-link" style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, color: "var(--text)", textDecoration: "none" }}
                          onClick={() => { setOpen(false); void markRead({ ids: [n.id] }); }}>{n.title}</Link>
                      ) : (
                        <span style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, color: "var(--text)" }}>{n.title}</span>
                      )}
                      {n.body ? <span className="muted" style={{ fontSize: "0.72rem", marginTop: 2, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{n.body}</span> : null}
                      <span className="muted" style={{ display: "block", fontSize: "0.66rem", marginTop: 3 }}>
                        <time dateTime={n.createdAt} title={`${n.createdAt.slice(0, 16).replace("T", " ")} UTC`}>{timeAgo(n.createdAt)}</time>{n.read ? "" : " · unread"}
                      </span>
                    </span>
                    {!n.read ? <span aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: "var(--brand-500)", flexShrink: 0, marginTop: 6 }} /> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
      <button type="button" className="tb-icon-btn" aria-haspopup="true" aria-expanded={open} aria-label={`Notifications, ${unread} unread`} title="Notifications" onClick={() => setOpen((o) => !o)}>
        <Bell size={17} strokeWidth={1.75} aria-hidden />
        {unread > 0 ? (
          <span className="anim-scale-in" style={{ position: "absolute", top: 4, right: 4, minWidth: 15, height: 15, borderRadius: 999, background: "var(--danger-solid)", color: "#fff", fontSize: "0.6rem", fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 3px" }}>
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>
    </div>
  );
}
