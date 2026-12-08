import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity/actor";
import type { AppRole } from "@/modules/identity/roleMapping";
import { buildNav, isActive } from "@/ui/shell/nav";
import { parseTheme, SYSTEM_THEME_SCRIPT, THEME_COOKIE } from "@/ui/theme/theme";

const actor = (role: AppRole): Actor => ({ employeeId: "e", userAccountId: "u", role, groupIds: [], triageGroupIds: [] });
const ALL_ON = { AGENTS_VIEW_ALL_TICKETS: false, CHANGES_ENABLED: true, APPROVALS_ENABLED: true, EMAIL_INTAKE_ENABLED: true };
const ALL_OFF = { AGENTS_VIEW_ALL_TICKETS: false, CHANGES_ENABLED: false, APPROVALS_ENABLED: false, EMAIL_INTAKE_ENABLED: false };
const hrefs = (role: AppRole, cfg = ALL_ON, localDemo = false) => buildNav(actor(role), cfg, { localDemo }).groups.flatMap((g) => g.items.map((i) => i.href));

/** The App Router page file for a nav href (route groups in parentheses are invisible in the URL). */
function pageExists(href: string): boolean {
  const app = join(process.cwd(), "src", "app");
  const groups = ["", "(employee)", "(agent)", "(admin)"];
  return groups.some((g) => existsSync(join(app, g, ...href.split("/").filter(Boolean), "page.tsx")));
}

describe("role-aware navigation", () => {
  it("only links to pages that exist, for every role and flag combination", () => {
    for (const role of ["employee", "submitter", "agent", "manager", "admin"] as AppRole[]) {
      for (const cfg of [ALL_ON, ALL_OFF]) {
        for (const href of [...hrefs(role, cfg, true), buildNav(actor(role), cfg).create.href]) expect(pageExists(href), `${role} ${href}`).toBe(true);
      }
    }
  });

  it("employees get the self-service portal only", () => {
    expect(hrefs("employee")).toEqual(["/", "/my/tickets", "/my/tickets/new", "/my/approvals", "/kb"]);
    const nav = buildNav(actor("employee"), ALL_ON);
    expect(nav.search).toBe(false);
    expect(nav.create.href).toBe("/my/tickets/new");
    expect(nav.subtitle).toBe("Self-Service Portal");
  });

  it("submitters can log tickets for others but have no queue", () => {
    const h = hrefs("submitter");
    expect(h).toContain("/desk/tickets/new");
    expect(h).toContain("/desk/inbox");
    expect(h).not.toContain("/desk");
    expect(buildNav(actor("submitter"), ALL_ON).search).toBe(false);
  });

  it("agents get queues and search; administration stays with admins", () => {
    const h = hrefs("agent");
    expect(h).toEqual(expect.arrayContaining(["/desk", "/desk/dashboard", "/desk/kb", "/desk/changes"]));
    expect(h.some((x) => x.startsWith("/admin"))).toBe(false);
    expect(buildNav(actor("agent"), ALL_ON).search).toBe(true);
    expect(hrefs("manager")).toContain("/admin/reports");
    expect(hrefs("manager")).not.toContain("/admin");
    expect(hrefs("admin")).toEqual(expect.arrayContaining(["/admin", "/admin/groups", "/admin/sla", "/admin/changes"]));
  });

  it("feature flags hide their entries", () => {
    const h = hrefs("admin", ALL_OFF);
    for (const off of ["/my/approvals", "/desk/changes", "/admin/changes", "/desk/inbox"]) expect(h).not.toContain(off);
  });

  it("the local demo page is listed only when the local checks pass", () => {
    expect(hrefs("admin", ALL_ON, false)).not.toContain("/admin/local-demo");
    expect(hrefs("admin", ALL_ON, true)).toContain("/admin/local-demo");
  });

  it("marks exactly one active entry for detail pages", () => {
    const nav = buildNav(actor("agent"), ALL_ON);
    const active = (p: string) => nav.groups.flatMap((g) => g.items).filter((i) => isActive(i.match, p)).map((i) => i.href);
    expect(active("/desk/tickets/INC0000001")).toEqual(["/desk"]);
    expect(active("/desk/tickets/new")).toEqual(["/desk/tickets/new"]);
    expect(active("/my/tickets/REQ0000002")).toEqual(["/my/tickets"]);
    expect(active("/my/tickets/new")).toEqual(["/my/tickets/new"]);
    expect(active("/kb/how-to-vpn")).toEqual(["/kb"]);
    expect(active("/")).toEqual(["/"]);
  });
});

describe("theme", () => {
  it("accepts only light or dark from the cookie", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("<script>")).toBeUndefined();
    expect(parseTheme(undefined)).toBeUndefined();
  });

  it("the pre-paint script defers to the cookie and only ever sets dark", () => {
    expect(SYSTEM_THEME_SCRIPT).toContain(`${THEME_COOKIE}=`);
    expect(SYSTEM_THEME_SCRIPT).toContain('"data-theme","dark"');
    expect(SYSTEM_THEME_SCRIPT).not.toMatch(/innerHTML|eval|fetch/);
  });
});
