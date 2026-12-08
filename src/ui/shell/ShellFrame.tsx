"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  BookOpen, ChartColumn, ChevronDown, ChevronRight, FilePenLine, FlaskConical, Gauge, GitPullRequest, House, Inbox, LogOut, Menu,
  MessageSquare, PanelLeftClose, PanelLeftOpen, Plus, CirclePlus, Search, Settings, ShieldCheck, SquareCheckBig, Tags, Ticket, Timer,
  UserPlus, Users, type LucideIcon,
} from "lucide-react";
import { InfoHint } from "@/ui/ds/InfoHint";
import { Avatar } from "@/ui/ds/display";
import { NotificationBell } from "@/ui/notifications/NotificationBell";
import { ThemeToggle } from "@/ui/theme/ThemeToggle";
import { signOutAction } from "./actions";
import { isActive, RAIL_COOKIE, type NavIcon, type ShellNav } from "./nav";

export interface ShellUser { name: string; email: string; jobTitle: string | null; role: string }

type RailMode = "full" | "collapsed" | "drawer";

const ICONS: Record<NavIcon, LucideIcon> = {
  home: House, ticket: Ticket, "plus-circle": CirclePlus, book: BookOpen, "check-square": SquareCheckBig, inbox: Inbox, gauge: Gauge,
  "git-pull-request": GitPullRequest, "file-pen": FilePenLine, "user-plus": UserPlus, "bar-chart": ChartColumn, settings: Settings, users: Users,
  tags: Tags, timer: Timer, "message-square": MessageSquare, "shield-check": ShieldCheck, flask: FlaskConical,
};
const NAV_ICON = { size: 18, strokeWidth: 1.75, "aria-hidden": true } as const;
const ROW_HEIGHT = 36;
const ROLE_LABEL: Record<string, string> = { employee: "Employee", submitter: "Submitter", agent: "Agent", manager: "Manager", admin: "Administrator" };

// Breakpoints from Netlink Support: >= 1280px full rail, 768-1280px collapsed rail, < 768px drawer.
function widthMode(): RailMode {
  const w = window.innerWidth;
  if (w < 768) return "drawer";
  if (w < 1280) return "collapsed";
  return "full";
}
function subscribeResize(cb: () => void) {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
}

export function ShellFrame({ nav, user, initialCollapsed, banner, children }: {
  nav: ShellNav; user: ShellUser; initialCollapsed: boolean; banner?: ReactNode; children: ReactNode;
}) {
  const pathname = usePathname() ?? "/";
  const autoMode = useSyncExternalStore(subscribeResize, widthMode, () => "full" as RailMode);
  const [pinnedCollapsed, setPinnedCollapsed] = useState(initialCollapsed);
  // The drawer belongs to the page it was opened on, so navigating closes it without an effect.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawerOpen = autoMode === "drawer" && drawerPath === pathname;
  const railMode: RailMode = autoMode === "full" && pinnedCollapsed ? "collapsed" : autoMode;

  const closeDrawer = useCallback(() => setDrawerPath(null), []);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeDrawer(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, closeDrawer]);

  const togglePinned = () => {
    const next = !pinnedCollapsed;
    document.cookie = `${RAIL_COOKIE}=${next ? "collapsed" : "full"}; Max-Age=${60 * 60 * 24 * 365}; Path=/; SameSite=Lax`;
    setPinnedCollapsed(next);
  };

  return (
    <div style={{ display: "flex", height: "100vh", overflow: "hidden", background: "var(--bg)" }}>
      {railMode !== "drawer" ? (
        <IconRail nav={nav} pathname={pathname} collapsed={railMode === "collapsed"} canPin={autoMode === "full"} pinned={pinnedCollapsed} onTogglePin={togglePinned} />
      ) : null}
      {railMode === "drawer" && drawerOpen ? (
        <>
          <div className="overlay-in" onClick={closeDrawer} aria-hidden style={{ position: "fixed", inset: 0, background: "var(--scrim)", backdropFilter: "var(--backdrop-blur)", WebkitBackdropFilter: "var(--backdrop-blur)", zIndex: 60 }} />
          <div className="drawer-in" role="dialog" aria-modal="true" aria-label="Navigation" style={{ position: "fixed", top: 0, left: 0, bottom: 0, zIndex: 61, display: "flex" }}>
            <IconRail nav={nav} pathname={pathname} collapsed={false} onNavigate={closeDrawer} />
          </div>
        </>
      ) : null}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <TopBar nav={nav} user={user} pathname={pathname} railMode={railMode} onOpenDrawer={() => setDrawerPath(pathname)} />
        {banner}
        <main id="main" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <div className="page-pad anim-fade-up">{children}</div>
        </main>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- Rail

function IconRail({ nav, pathname, collapsed, onNavigate, canPin, pinned, onTogglePin }: {
  nav: ShellNav; pathname: string; collapsed: boolean; onNavigate?: () => void; canPin?: boolean; pinned?: boolean; onTogglePin?: () => void;
}) {
  const router = useRouter();
  return (
    <aside className={`rail${collapsed ? " collapsed" : ""}`} aria-label="Main navigation"
      style={{ width: collapsed ? 64 : 234, flexShrink: 0, background: "var(--chrome)", color: "var(--chrome-fg)", display: "flex", flexDirection: "column", padding: collapsed ? "14px 10px" : "16px 14px", gap: 6, height: "100%", borderRight: "1px solid var(--chrome-border)", transition: "width var(--dur-3) var(--ease)" }}>
      <Link href={nav.homeHref} aria-label="Netlink ITSM home" onClick={onNavigate}
        style={{ display: "flex", alignItems: "center", justifyContent: collapsed ? "center" : "flex-start", gap: 10, padding: collapsed ? "4px 0 10px" : "4px 4px 12px", textDecoration: "none", color: "inherit", minWidth: 0 }}>
        <div style={{ width: 32, height: 32, borderRadius: "var(--r-sm)", background: "var(--brand-gradient)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, color: "#fff", fontSize: "0.95rem", flexShrink: 0, boxShadow: "var(--shadow-brand), inset 0 1px 0 rgba(255,255,255,0.18)" }}>N</div>
        {!collapsed ? (
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: "0.9rem", fontWeight: 700, letterSpacing: "-0.015em", color: "var(--chrome-fg)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>Netlink Support</div>
            <div style={{ fontSize: "0.62rem", fontWeight: 600, color: "var(--chrome-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", letterSpacing: "0.09em", textTransform: "uppercase", marginTop: 1 }}>{nav.subtitle}</div>
          </div>
        ) : null}
      </Link>

      <button type="button" className="btn btn-primary" aria-label={nav.create.label} title={collapsed ? nav.create.label : undefined}
        onClick={() => { onNavigate?.(); router.push(nav.create.href); }}
        style={{ margin: collapsed ? "4px 0 6px" : "2px 0 6px", padding: collapsed ? "0.55rem 0" : undefined, width: collapsed ? "100%" : "auto" }}>
        <Plus size={15} strokeWidth={2.25} aria-hidden />
        {!collapsed ? <span>{nav.create.label}</span> : null}
      </button>

      <div style={{ height: 1, background: "var(--chrome-border)", margin: "4px 0 6px" }} />

      <nav style={{ display: "flex", flexDirection: "column", gap: 2, overflow: "hidden auto" }}>
        {nav.groups.map((group, gi) => (
          <div key={group.caption ?? gi} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {group.caption ? (collapsed ? <div aria-hidden style={{ height: 1, background: "var(--chrome-border)", margin: "8px 6px" }} /> : <div className="rail-group">{group.caption}</div>) : null}
            {group.items.map((item) => {
              const Icon = ICONS[item.icon];
              const active = isActive(item.match, pathname);
              return (
                <Link key={item.href} href={item.href} aria-label={`${item.label}. ${item.description}`} aria-current={active ? "page" : undefined}
                  title={collapsed ? `${item.label}: ${item.description}` : undefined} className={`rail-item${active ? " active" : ""}`} onClick={onNavigate}>
                  <span style={{ display: "inline-flex", width: 20, justifyContent: "center", flexShrink: 0 }}><Icon {...NAV_ICON} /></span>
                  <span className="rail-label">{item.label}</span>
                  <span className="rail-info-hint"><InfoHint text={item.description} side="right" size={12} nested /></span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 2, paddingTop: 8, borderTop: "1px solid var(--chrome-border)" }}>
        {canPin ? (
          <button type="button" className="rail-item" onClick={onTogglePin} aria-label={pinned ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? (pinned ? "Expand sidebar" : "Collapse sidebar") : undefined}>
            <span style={{ display: "inline-flex", width: 20, justifyContent: "center", flexShrink: 0 }}>{pinned ? <PanelLeftOpen {...NAV_ICON} /> : <PanelLeftClose {...NAV_ICON} />}</span>
            <span className="rail-label">{pinned ? "Expand" : "Collapse"}</span>
          </button>
        ) : null}
        <div style={{ display: "flex", alignItems: "center", justifyContent: collapsed ? "center" : "space-between", padding: collapsed ? "6px 0" : "6px 8px", color: "var(--chrome-muted)", fontSize: "0.78rem", fontWeight: 600 }}>
          {!collapsed ? <span>Theme</span> : null}
          <ThemeToggle size={32} />
        </div>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------- Top bar

const DETAIL_TITLES: { prefix: string; title: string }[] = [
  { prefix: "/desk/tickets/", title: "Ticket" },
  { prefix: "/my/tickets/", title: "Request" },
  { prefix: "/desk/changes/calendar", title: "Calendar" },
  { prefix: "/desk/changes/new", title: "New change" },
  { prefix: "/desk/changes/", title: "Change" },
  { prefix: "/desk/kb/new", title: "New article" },
  { prefix: "/desk/kb/", title: "Article" },
  { prefix: "/kb/", title: "Article" },
];

/** Breadcrumb from the navigation: the active entry's group (or the entry itself, for a detail page) and the current section. */
function crumbs(nav: ShellNav, pathname: string): { parent: { label: string; href?: string } | null; title: string } {
  for (const group of nav.groups) {
    for (const item of group.items) {
      if (!isActive(item.match, pathname)) continue;
      if (pathname !== item.href) {
        const detail = DETAIL_TITLES.find((d) => pathname.startsWith(d.prefix));
        if (detail) return { parent: { label: item.label, href: item.href }, title: detail.title };
      }
      return { parent: group.caption ? { label: group.caption } : null, title: item.label };
    }
  }
  return { parent: null, title: "Netlink Support" };
}

function TopBar({ nav, user, pathname, railMode, onOpenDrawer }: { nav: ShellNav; user: ShellUser; pathname: string; railMode: RailMode; onOpenDrawer: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [mobileSearch, setMobileSearch] = useState(false);
  const { parent, title } = crumbs(nav, pathname);

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    const term = q.trim();
    setMobileSearch(false);
    router.push(term ? `/desk?view=assigned&q=${encodeURIComponent(term)}` : "/desk");
  }

  return (
    <header style={{ flexShrink: 0, background: "var(--surface)", borderBottom: "1px solid var(--border)" }}>
      <div style={{ height: 60, display: "flex", alignItems: "center", gap: 12, padding: "0 16px 0 20px" }}>
        {railMode === "drawer" ? (
          <button type="button" className="tb-icon-btn" aria-label="Open navigation" title="Open navigation" onClick={onOpenDrawer}><Menu size={18} strokeWidth={1.75} aria-hidden /></button>
        ) : null}

        <nav aria-label="Breadcrumb" className="tb-title" style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          {parent ? (
            <>
              {parent.href ? <Link href={parent.href} className="crumb">{parent.label}</Link> : <span className="crumb">{parent.label}</span>}
              <span className="crumb-sep" aria-hidden><ChevronRight size={13} strokeWidth={2} aria-hidden /></span>
            </>
          ) : null}
          <span className="crumb crumb-current" aria-current="page">{title}</span>
        </nav>

        {nav.search ? (
          <form onSubmit={submitSearch} className="tb-search" role="search">
            <div style={{ position: "relative", width: "100%", maxWidth: 560 }}>
              <span aria-hidden style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--muted)", display: "flex", pointerEvents: "none" }}><Search size={15} strokeWidth={1.9} aria-hidden /></span>
              <input className="input" aria-label="Search tickets" placeholder="Search tickets, references, words…" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} style={{ paddingLeft: 34, height: ROW_HEIGHT, fontSize: "0.85rem" }} />
            </div>
          </form>
        ) : (
          <div style={{ flex: 1 }} />
        )}
        {nav.search ? <div className="tb-search-toggle" style={{ flex: 1 }} /> : null}

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0, marginLeft: "auto" }}>
          {nav.search ? (
            <span className="tb-search-toggle">
              <button type="button" className="tb-icon-btn" aria-label="Search" title="Search" aria-expanded={mobileSearch} onClick={() => setMobileSearch((s) => !s)}><Search size={17} strokeWidth={1.9} aria-hidden /></button>
            </span>
          ) : null}
          <Link href={nav.create.href} className="btn btn-primary" style={{ height: ROW_HEIGHT, padding: "0 13px" }} aria-label={nav.create.short}>
            <Plus size={15} strokeWidth={2.25} aria-hidden />
            <span className="tb-new-label">{nav.create.short}</span>
          </Link>
          <NotificationBell />
          <div aria-hidden style={{ width: 1, height: 26, background: "var(--border)", flexShrink: 0 }} />
          <ProfileMenu user={user} />
        </div>
      </div>

      {mobileSearch && nav.search ? (
        <form onSubmit={submitSearch} className="anim-fade-in" role="search" style={{ padding: "0 16px 10px", display: "flex", gap: 8 }}>
          <input className="input" autoFocus aria-label="Search tickets" placeholder="Search tickets, references, words…" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} style={{ height: ROW_HEIGHT, fontSize: "0.85rem" }} />
          <button className="btn btn-ghost" type="submit" style={{ height: ROW_HEIGHT }}>Go</button>
        </form>
      ) : null}
    </header>
  );
}

function ProfileMenu({ user }: { user: ShellUser }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const role = ROLE_LABEL[user.role] ?? user.role;
  return (
    <div style={{ position: "relative" }}>
      <button type="button" aria-haspopup="true" aria-expanded={open} aria-label={`Account: ${user.name}, ${role}`} onClick={() => setOpen((o) => !o)}
        className="tb-icon-btn" style={{ width: "auto", padding: "0 6px 0 4px", gap: 8 }}>
        <Avatar name={user.name} size={28} />
        <span className="hide-sm" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", lineHeight: 1.15, maxWidth: 160 }}>
          <span style={{ fontSize: "0.8rem", fontWeight: 650, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 160 }}>{user.name}</span>
          <span style={{ fontSize: "0.66rem", fontWeight: 600, color: "var(--muted)" }}>{role}</span>
        </span>
        <ChevronDown size={14} strokeWidth={2} aria-hidden style={{ color: "var(--muted)" }} />
      </button>
      {open ? (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 39 }} aria-hidden />
          <div role="menu" aria-label="Account" className="menu-pop"
            style={{ position: "absolute", top: "calc(100% + 8px)", right: 0, width: 260, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "var(--r-lg)", boxShadow: "var(--shadow-lg)", padding: 6, zIndex: 40 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", padding: "0.55rem 0.6rem 0.65rem", borderBottom: "1px solid var(--border)", marginBottom: 4 }}>
              <Avatar name={user.name} size={36} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "0.86rem", fontWeight: 700, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.name}</div>
                {user.email ? <div className="muted" style={{ fontSize: "0.74rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.email}</div> : null}
                <div style={{ marginTop: 4, display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <span className="badge" style={{ background: "var(--brand-50)", color: "var(--brand-700)", borderColor: "var(--brand-100)", fontSize: "0.64rem" }}>{role}</span>
                  {user.jobTitle ? <span className="muted" style={{ fontSize: "0.7rem" }}>{user.jobTitle}</span> : null}
                </div>
              </div>
            </div>
            <form action={signOutAction}>
              <button type="submit" role="menuitem" className="menu-item"><LogOut size={15} strokeWidth={1.9} aria-hidden /> Sign out</button>
            </form>
          </div>
        </>
      ) : null}
    </div>
  );
}
