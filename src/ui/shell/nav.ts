import type { Actor } from "@/modules/identity/actor";
import { can } from "@/modules/identity/permissions";
import { atLeast } from "@/modules/identity/roleMapping";
import type { AppConfig } from "@/platform/config/env";

// Role-aware navigation, built on the server from the actor and configuration. Only routes that exist are listed, and each entry uses the
// same permission check as its page. Hiding a link is cosmetic: every page and API enforces the role again.

export type NavIcon =
  | "home" | "ticket" | "plus-circle" | "book" | "check-square" | "inbox" | "gauge" | "git-pull-request" | "file-pen"
  | "user-plus" | "bar-chart" | "settings" | "users" | "tags" | "timer" | "message-square" | "shield-check" | "flask";

export interface NavItem {
  href: string;
  label: string;
  description: string;
  icon: NavIcon;
  /** Path prefixes that make this entry active; `exact` entries match only their own path. */
  match: { exact?: string[]; prefix?: string[]; not?: string[] };
}

export interface NavGroup { caption?: string; items: NavItem[] }

export interface ShellNav {
  groups: NavGroup[];
  /** The primary create button at the top of the rail and in the top bar. */
  create: { href: string; label: string; short: string };
  /** Agents get the global ticket search in the top bar. */
  search: boolean;
  /** Sub-title under the brand. */
  subtitle: string;
  /** Where the brand mark links to. */
  homeHref: string;
}

type Flags = Pick<AppConfig, "AGENTS_VIEW_ALL_TICKETS" | "CHANGES_ENABLED" | "APPROVALS_ENABLED" | "EMAIL_INTAKE_ENABLED">;

export function buildNav(actor: Actor, cfg: Flags, opts: { localDemo?: boolean } = {}): ShellNav {
  const role = actor.role;
  const policy = { agentsViewAllTickets: cfg.AGENTS_VIEW_ALL_TICKETS };
  const isAgent = can(role, "ticket.view.queue", policy);
  const assisted = can(role, "ticket.create.assisted");

  const home: NavItem = { href: "/", label: "Home", description: "Your overview: what needs attention and where to go next.", icon: "home", match: { exact: ["/"] } };

  const requests: NavItem[] = [
    { href: "/my/tickets", label: "My Requests", description: "Every request you have raised and where each one stands.", icon: "ticket", match: { prefix: ["/my/tickets"], not: ["/my/tickets/new"] } },
    { href: "/my/tickets/new", label: "Raise a Request", description: "Report a problem or ask IT for something.", icon: "plus-circle", match: { exact: ["/my/tickets/new"] } },
    ...(cfg.APPROVALS_ENABLED ? [{ href: "/my/approvals", label: "Approvals", description: "Requests from your team that need your decision.", icon: "check-square", match: { prefix: ["/my/approvals"] } } satisfies NavItem] : []),
  ];
  const helpCenter: NavItem = { href: "/kb", label: "Help Center", description: "Published knowledge articles and how-to guides.", icon: "book", match: { prefix: ["/kb"] } };

  const operations: NavItem[] = [
    ...(isAgent ? [{ href: "/desk", label: "Tickets", description: "Your queues: assigned to you, your groups, triage and breaching soon.", icon: "ticket", match: { exact: ["/desk"], prefix: ["/desk/tickets/"], not: ["/desk/tickets/new"] } } satisfies NavItem] : []),
    ...(assisted ? [{ href: "/desk/tickets/new", label: "Log for Employee", description: "Raise a ticket on behalf of an employee who phoned or walked up.", icon: "user-plus", match: { exact: ["/desk/tickets/new"] } } satisfies NavItem] : []),
    ...(assisted && cfg.EMAIL_INTAKE_ENABLED ? [{ href: "/desk/inbox", label: "E-mail Intake", description: "Support e-mails held for review before they become tickets.", icon: "inbox", match: { prefix: ["/desk/inbox"] } } satisfies NavItem] : []),
    ...(cfg.CHANGES_ENABLED && can(role, "change.view") ? [{ href: "/desk/changes", label: "Changes", description: "Change requests, approvals and the change calendar.", icon: "git-pull-request", match: { prefix: ["/desk/changes"] } } satisfies NavItem] : []),
  ];

  const resources: NavItem[] = [
    ...(can(role, "reports.team") ? [{ href: "/desk/dashboard", label: "Dashboard", description: "Volumes, SLA performance and backlog for your groups.", icon: "gauge", match: { prefix: ["/desk/dashboard"] } } satisfies NavItem] : []),
    ...(can(role, "kb.write") ? [{ href: "/desk/kb", label: "Knowledge", description: "Write, review and publish knowledge articles.", icon: "file-pen", match: { prefix: ["/desk/kb"] } } satisfies NavItem] : []),
    ...(can(role, "reports.all") ? [{ href: "/admin/reports", label: "Reports", description: "Organisation-wide reports and CSV export.", icon: "bar-chart", match: { prefix: ["/admin/reports"] } } satisfies NavItem] : []),
  ];

  const admin: NavItem[] = can(role, "config.manage")
    ? [
        { href: "/admin", label: "Administration", description: "All configuration areas in one place.", icon: "settings", match: { exact: ["/admin"] } },
        { href: "/admin/groups", label: "Groups", description: "Assignment groups and their members.", icon: "users", match: { prefix: ["/admin/groups"] } },
        { href: "/admin/categories", label: "Categories", description: "Request categories and where they route.", icon: "tags", match: { prefix: ["/admin/categories"] } },
        { href: "/admin/sla", label: "SLA Policies", description: "Response and resolution targets and business calendars.", icon: "timer", match: { prefix: ["/admin/sla"] } },
        { href: "/admin/canned-responses", label: "Canned Responses", description: "Reusable reply templates for agents.", icon: "message-square", match: { prefix: ["/admin/canned-responses"] } },
        ...(cfg.CHANGES_ENABLED ? [{ href: "/admin/changes", label: "Change Board", description: "Change advisory board members and rules.", icon: "shield-check", match: { prefix: ["/admin/changes"] } } satisfies NavItem] : []),
        ...(opts.localDemo ? [{ href: "/admin/local-demo", label: "Local Demo", description: "Captured e-mail and Teams posts on this machine only.", icon: "flask", match: { prefix: ["/admin/local-demo"] } } satisfies NavItem] : []),
      ]
    : [];

  const groups: NavGroup[] = isAgent
    ? [
        { items: [home] },
        { caption: "Operations", items: operations },
        { caption: "Resources", items: [...resources, helpCenter] },
        { caption: "My Requests", items: requests },
      ]
    : [
        { items: [home, ...requests, helpCenter] },
        ...(operations.length ? [{ caption: "Service Desk", items: operations }] : []),
        ...(resources.length ? [{ caption: "Resources", items: resources }] : []),
      ];
  if (admin.length) groups.push({ caption: "Administration", items: admin });

  const create = assisted && atLeast(role, "agent")
    ? { href: "/desk/tickets/new", label: "Create Ticket", short: "New ticket" }
    : { href: "/my/tickets/new", label: "New Request", short: "New request" };

  return {
    groups: groups.filter((g) => g.items.length > 0),
    create,
    search: isAgent,
    subtitle: isAgent ? "Enterprise ITSM" : "Self-Service Portal",
    homeHref: "/",
  };
}

export function isActive(match: NavItem["match"], pathname: string): boolean {
  if (match.not?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  if (match.exact?.includes(pathname)) return true;
  return match.prefix?.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : `${p}/`) || (p.endsWith("/") && pathname.startsWith(p))) ?? false;
}

/** Cookie holding the person's choice to keep the wide-screen rail collapsed. */
export const RAIL_COOKIE = "itsm_rail";
