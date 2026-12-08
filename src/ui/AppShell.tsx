import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { isMaintenanceOn } from "@/platform/http/maintenance";
import { checkLocalEnvironment, localOnlySettingsRequested } from "@/platform/localOnly";
import { buildNav, RAIL_COOKIE } from "@/ui/shell/nav";
import { ShellFrame, type ShellUser } from "@/ui/shell/ShellFrame";

// Application shell (Netlink Support layout): graphite navigation rail, top bar, scrolling content region. The navigation is built here on
// the server from the signed-in actor; the page itself still checks permissions.
export async function AppShell({ children }: { children: ReactNode }) {
  const actor = await getPageActor();
  const cfg = loadConfig();
  const maintenance = isMaintenanceOn();
  const banner = maintenance ? (
    <p role="status" style={{ margin: 0, padding: "0.55rem 1.25rem", fontSize: "0.82rem", background: "var(--warning-bg)", color: "var(--warning-fg)", borderBottom: "1px solid var(--warning-border)" }}>
      The system is in read-only maintenance. You can read tickets, but changes and sign-in are paused for a few minutes.
    </p>
  ) : null;

  if (!actor) {
    // Signed-out pages that still use the shell (none today) get the content region only.
    return <main className="page-pad">{banner}{children}</main>;
  }

  const employee = await prisma.employee.findUnique({ where: { id: actor.employeeId }, select: { displayName: true, mail: true, userPrincipalName: true, jobTitle: true } });
  const user: ShellUser = {
    name: employee?.displayName ?? "Signed in",
    email: employee?.mail ?? employee?.userPrincipalName ?? "",
    jobTitle: employee?.jobTitle ?? null,
    role: actor.role,
  };
  const localDemo = localOnlySettingsRequested(cfg) && checkLocalEnvironment().ok;
  const nav = buildNav(actor, cfg, { localDemo });
  const railCollapsed = (await cookies()).get(RAIL_COOKIE)?.value === "collapsed";

  return (
    <ShellFrame nav={nav} user={user} initialCollapsed={railCollapsed} banner={banner}>
      {children}
    </ShellFrame>
  );
}
