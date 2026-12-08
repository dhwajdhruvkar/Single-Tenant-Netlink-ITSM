import { expect, test } from "@playwright/test";
import { BASE, contextFor, cookieValue, makeUser, PNG, prisma } from "./support";

test.afterAll(async () => { await prisma.$disconnect(); });

const api = (cookie?: string, extra: Record<string, string> = {}) => ({ extraHTTPHeaders: { ...(cookie ? { Cookie: `authjs.session-token=${cookie}` } : {}), Origin: BASE, ...extra } });

test.describe("sessions", () => {
  test("no cookie: pages redirect to sign-in, API answers 401 JSON", async ({ request, page }) => {
    await page.goto("/my/tickets");
    await expect(page).toHaveURL(/\/signin/);
    const r = await request.get("/api/tickets");
    expect(r.status()).toBe(401);
    expect((await r.json()).error.code).toBe("unauthenticated");
  });

  test("tampered, wrong-secret, expired and garbage cookies are all rejected", async ({ playwright }) => {
    const u = await makeUser("employee");
    const good = await cookieValue(u);
    const bad: Record<string, string> = {
      tampered: good.slice(0, -4) + (good.endsWith("AAAA") ? "BBBB" : "AAAA"),
      "wrong secret": await cookieValue(u, { secret: "another-secret-another-secret-another-secret" }),
      expired: await cookieValue(u, { maxAge: -60 }),
      garbage: "not-a-jwt",
      empty: "",
    };
    for (const [name, cookie] of Object.entries(bad)) {
      const ctx = await playwright.request.newContext({ baseURL: BASE, ...api(cookie) });
      expect((await ctx.get("/api/me")).status(), name).toBe(401);
      await ctx.dispose();
    }
    const ok = await playwright.request.newContext({ baseURL: BASE, ...api(good) });
    expect((await ok.get("/api/me")).status()).toBe(200);
    await ok.dispose();
  });

  test("a revoked session (version bump) and a disabled account stop working on the next request", async ({ playwright }) => {
    const u = await makeUser("employee");
    const ctx = await playwright.request.newContext({ baseURL: BASE, ...api(await cookieValue(u)) });
    expect((await ctx.get("/api/me")).status()).toBe(200);
    await prisma.userAccount.update({ where: { id: u.accountId }, data: { sessionVersion: { increment: 1 } } });
    expect((await ctx.get("/api/me")).status()).toBe(401);
    const v = await makeUser("employee");
    const ctx2 = await playwright.request.newContext({ baseURL: BASE, ...api(await cookieValue(v)) });
    expect((await ctx2.get("/api/me")).status()).toBe(200);
    await prisma.userAccount.update({ where: { id: v.accountId }, data: { status: "disabled" } });
    expect((await ctx2.get("/api/me")).status()).toBe(401);
    await ctx.dispose(); await ctx2.dispose();
  });
});

test.describe("access", () => {
  test("an employee sees the forbidden page, not the agent or admin screens, and the API says 403", async ({ browser }) => {
    const u = await makeUser("employee");
    const c = await contextFor(browser, u);
    const p = await c.newPage();
    for (const path of ["/desk", "/desk/dashboard", "/admin", "/admin/reports", "/admin/groups"]) {
      await p.goto(path);
      await expect(p.getByRole("main")).not.toContainText(/Service desk|Administration|Created vs resolved/);
    }
    for (const path of ["/api/reports/summary", "/api/admin/groups", "/api/directory/employees?q=ab"]) expect((await c.request.get(path)).status(), path).toBe(403);
    await c.close();
  });

  test("somebody else's ticket is a 404 in the browser and over the API", async ({ browser }) => {
    const owner = await makeUser("employee"), other = await makeUser("employee");
    const g = await prisma.assignmentGroup.create({ data: { name: `g-${Math.random()}` } });
    const number = Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT nextval(pg_get_serial_sequence('"Ticket"', 'number')) AS n`)[0].n);
    const t = await prisma.ticket.create({ data: { number, reference: `INC${String(number).padStart(7, "0")}`, type: "incident", channel: "portal", subject: "private", description: "d", impact: "low", urgency: "low", priority: "p4", requesterName: "o", requesterEmployeeId: owner.employeeId, createdByEmployeeId: owner.employeeId, assignmentGroupId: g.id } });
    const c = await contextFor(browser, other);
    const p = await c.newPage();
    const r = await p.goto(`/my/tickets/${t.reference}`);
    expect(r?.status()).toBe(404);
    expect((await c.request.get(`/api/tickets/${t.reference}`)).status()).toBe(404);
    expect((await c.request.get(`/api/tickets/INC9999999`)).status()).toBe(404);
    await c.close();
  });

  test("a foreign Origin cannot change anything with the user's cookie", async ({ playwright }) => {
    const u = await makeUser("employee");
    const ctx = await playwright.request.newContext({ baseURL: BASE, extraHTTPHeaders: { Cookie: `authjs.session-token=${await cookieValue(u)}`, Origin: "https://evil.example", "Content-Type": "application/json" } });
    const r = await ctx.post("/api/tickets/self", { data: { type: "incident", subject: "from evil", description: "x", impact: "low", urgency: "low" } });
    expect(r.status()).toBe(403);
    expect(await prisma.ticket.count({ where: { subject: "from evil" } })).toBe(0);
    await ctx.dispose();
  });
});

test.describe("browser hardening", () => {
  test("pages run under the CSP with no violations, and stored script/markup in tickets and files stays inert", async ({ browser }) => {
    const u = await makeUser("employee");
    const c = await contextFor(browser, u);
    const p = await c.newPage();
    const violations: string[] = [], errors: string[] = [];
    let dialogs = 0;
    p.on("dialog", (d) => { dialogs++; void d.dismiss(); });
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await p.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => ((window as unknown as { __v: string[] }).__v = ((window as unknown as { __v?: string[] }).__v ?? []).concat(`${e.violatedDirective} ${e.blockedURI}`))));

    await p.goto("/my/tickets/new");
    await p.getByLabel("Subject").fill("<script>window.__pwned=1</script><img src=x onerror=alert(1)>");
    await p.getByLabel("Description").fill("<svg onload=alert(2)> and `<b>bold</b>`");
    await p.getByLabel("Attachments (optional)").setInputFiles({ name: "<img src=x onerror=alert(3)>.png", mimeType: "image/png", buffer: PNG });
    await p.getByRole("button", { name: "Submit ticket" }).click();
    await p.waitForURL(/\/my\/tickets\/INC\d+/);
    for (const path of [p.url(), "/my/tickets", "/my/tickets/new"]) {
      await p.goto(path);
      await p.waitForLoadState("networkidle");
      violations.push(...(await p.evaluate(() => (window as unknown as { __v?: string[] }).__v ?? [])));
    }
    await p.goto("/my/tickets");
    await expect(p.getByRole("main")).toContainText("<script>window.__pwned=1</script>"); // shown as text
    expect(await p.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await p.locator("main img[src='x'], main svg[onload], main script").count()).toBe(0);
    expect(dialogs).toBe(0);
    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
    const res = await p.request.get("/my/tickets");
    expect(res.headers()["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    await c.close();
  });

  test("client components hydrate: the notification bell opens", async ({ browser }) => {
    const c = await contextFor(browser, await makeUser("employee"));
    const p = await c.newPage();
    await p.goto("/my/tickets");
    const bell = p.getByRole("button", { name: /notification/i }).first();
    await bell.click();
    await expect(bell).toHaveAttribute("aria-expanded", "true");
    await c.close();
  });
});

test.describe("local demo sign-in", () => {
  test("does not exist on a production server: no persona form, and the demo callback creates no session", async ({ page, request }) => {
    await page.goto("/signin");
    await expect(page.getByText("Sign in with Microsoft")).toBeVisible();
    await expect(page.getByText(/Local demo sign-in/)).toHaveCount(0);
    await expect(page.locator("[name=persona]")).toHaveCount(0); // the persona picker is radio cards now; any control named persona counts

    const csrf = await (await request.get("/api/auth/csrf")).json();
    const r = await request.post("/api/auth/callback/local-demo", { form: { csrfToken: csrf.csrfToken, persona: "admin", password: "x".repeat(24) }, maxRedirects: 0, headers: { Origin: BASE } });
    expect(r.headers()["set-cookie"] ?? "").not.toContain("authjs.session-token=");
  });
});
