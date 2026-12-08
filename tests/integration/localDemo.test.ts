import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedDemo } from "../../prisma/seed-demo";
import { DEMO_PERSONAS } from "@/modules/identity/demoPersonas";
import { demoSignIn, endDemoSession } from "@/modules/identity/demoSignIn";
import { loadActor } from "@/modules/identity/loadActor";
import { LocalMailbox } from "@/modules/intake/localMailbox";
import { LocalDirectoryProvider } from "@/modules/local/demoDirectory";
import { CaptureMailSender } from "@/modules/notifications/providers/captureMailSender";
import { CaptureTeamsNotifier } from "@/modules/notifications/providers/captureTeamsNotifier";
import { TSX_CLI } from "../support/cli";
import { disconnect, resetDatabase, testDatabaseUrl, testPrisma } from "./setup";

// demoSignIn takes its environment as an argument: the guard sees the approved local values while the client talks to itsm_test.
const PASSWORD = "local-demo-test-password-123";
const LOCAL_ENV: Record<string, string> = {
  APP_ENV: "local", NODE_ENV: "development", APP_BASE_URL: "http://localhost:3000", DATABASE_URL: "postgresql://itsm:itsm@127.0.0.1:5432/itsm_dev",
  AUTH_SECRET: "s".repeat(40), AUTH_MODE: "demo", DEMO_LOGIN_PASSWORD: PASSWORD,
};
const db = testPrisma();
const quiet = () => undefined;

beforeAll(async () => {
  await resetDatabase(db);
  await seedDemo(db, quiet);
}, 120_000);
afterAll(async () => {
  await resetDatabase(db);
  await disconnect();
});

const clearRateLimit = () => db.rateLimitBucket.deleteMany({ where: { key: "auth.demo_signin" } });

describe("demo seed", () => {
  it("creates synthetic data in every ticket state, through the real services", async () => {
    const statuses = (await db.ticket.findMany({ select: { status: true } })).map((t) => t.status);
    for (const s of ["new", "assigned", "in_progress", "on_hold", "resolved", "closed"]) expect(statuses, s).toContain(s);
    expect(await db.ticket.count({ where: { resolveBreachedAt: { not: null } } })).toBeGreaterThan(0);
    expect(await db.ticket.count({ where: { priority: "p1" } })).toBeGreaterThan(0);
    expect(await db.approval.count({ where: { state: "pending" } })).toBeGreaterThan(0);
    expect(await db.changeRequest.count()).toBe(3);
    expect(await db.knowledgeArticle.count({ where: { status: "published" } })).toBe(3);
    expect(await db.auditLog.count({ where: { action: "ticket.create" } })).toBeGreaterThan(5);
    const mails = (await db.employee.findMany({ select: { mail: true } })).map((e) => e.mail ?? "");
    expect(mails.every((m) => m.endsWith(".invalid"))).toBe(true);
  });

  it("is idempotent: a second run changes nothing", async () => {
    const before = { tickets: await db.ticket.count(), employees: await db.employee.count(), audit: await db.auditLog.count() };
    expect(await seedDemo(db, quiet)).toEqual({ created: false });
    expect({ tickets: await db.ticket.count(), employees: await db.employee.count(), audit: await db.auditLog.count() }).toEqual(before);
  });

  it("refuses to run against anything but the local itsm_dev database", () => {
    for (const DATABASE_URL of [testDatabaseUrl(), "postgresql://itsm:itsm@db.example.com:5432/itsm_dev"]) {
      const r = spawnSync(process.execPath, [TSX_CLI, "prisma/seed-demo.ts"], { encoding: "utf8", env: { ...process.env, ...LOCAL_ENV, DATABASE_URL }, timeout: 60_000 });
      expect(r.status, r.stderr).toBe(2);
      expect(r.stderr).toMatch(/Refusing to load demo data/);
    }
    const r = spawnSync(process.execPath, [TSX_CLI, "prisma/seed-demo.ts"], { encoding: "utf8", env: { ...process.env, ...LOCAL_ENV, APP_ENV: "production" }, timeout: 60_000 });
    expect(r.status).toBe(2);
  }, 120_000);
});

describe("demo sign-in", () => {
  it.each(DEMO_PERSONAS.map((p) => [p.key, p.role]))("signs in %s with the role stored in the database (%s)", async (key, role) => {
    await clearRateLimit();
    const r = await demoSignIn(db, { persona: key, password: PASSWORD, requestOk: true }, LOCAL_ENV);
    expect(r.allowed).toBe(true);
    if (!r.allowed) return;
    // the same path as Microsoft sign-in from here on
    const actor = await loadActor(db, { uaid: r.userAccountId, eid: r.employeeId, sv: r.sessionVersion });
    expect(actor.role).toBe(role);
    expect(await db.auditLog.count({ where: { action: "auth.signin", entityId: r.userAccountId, changes: { path: ["method"], equals: "local_demo" } } })).toBeGreaterThan(0);
  });

  it("refuses a wrong password, an unknown persona and anything that is not a persona key", async () => {
    await clearRateLimit();
    for (const input of [
      { persona: "employee", password: "wrong-password-0000" },
      { persona: "employee", password: "" },
      { persona: "root", password: PASSWORD },
      { persona: { key: "admin" }, password: PASSWORD },
      { persona: "admin", password: [PASSWORD] },
    ]) {
      expect(await demoSignIn(db, { ...input, requestOk: true }, LOCAL_ENV)).toEqual({ allowed: false, reason: "invalid" });
    }
    expect(await db.auditLog.count({ where: { action: "auth.signin_denied", changes: { path: ["reason"], equals: "invalid_credentials" } } })).toBeGreaterThanOrEqual(5);
  });

  it("ignores roles and ids sent by the browser", async () => {
    await clearRateLimit();
    const r = await demoSignIn(db, { persona: "employee", password: PASSWORD, requestOk: true, ...({ role: "admin", employeeId: "x", oid: DEMO_PERSONAS[4].oid } as object) } as never, LOCAL_ENV);
    expect(r.allowed).toBe(true);
    if (r.allowed) expect((await loadActor(db, { uaid: r.userAccountId, eid: r.employeeId, sv: r.sessionVersion })).role).toBe("employee");
  });

  it.each([
    ["APP_ENV=production", { APP_ENV: "production" }],
    ["APP_ENV=staging", { APP_ENV: "staging" }],
    ["NODE_ENV=production", { NODE_ENV: "production" }],
    ["AUTH_MODE=entra", { AUTH_MODE: "entra" }],
    ["a remote database", { DATABASE_URL: "postgresql://u:p@prod-db.example.com:5432/itsm_dev" }],
    ["a public base URL", { APP_BASE_URL: "https://itsm.example.com" }],
    ["Vercel", { VERCEL: "1" }],
    ["Kubernetes", { KUBERNETES_SERVICE_HOST: "10.0.0.1" }],
  ])("is disabled with %s", async (_n, over) => {
    await clearRateLimit();
    expect(await demoSignIn(db, { persona: "admin", password: PASSWORD, requestOk: true }, { ...LOCAL_ENV, ...over })).toEqual({ allowed: false, reason: "disabled" });
  });

  it("is disabled for a request that did not come from this machine", async () => {
    expect(await demoSignIn(db, { persona: "admin", password: PASSWORD, requestOk: false }, LOCAL_ENV)).toEqual({ allowed: false, reason: "disabled" });
  });

  it("is rate limited", async () => {
    await clearRateLimit();
    const results = [];
    for (let i = 0; i < 12; i++) results.push(await demoSignIn(db, { persona: "employee", password: "nope-nope-nope-nope", requestOk: true }, LOCAL_ENV));
    expect(results.at(-1)).toEqual({ allowed: false, reason: "rate_limited" });
    expect(await demoSignIn(db, { persona: "employee", password: PASSWORD, requestOk: true }, LOCAL_ENV)).toEqual({ allowed: false, reason: "rate_limited" });
    await clearRateLimit();
  });

  it("refuses a disabled account, and sign-out ends the session for good", async () => {
    await clearRateLimit();
    const r = await demoSignIn(db, { persona: "submitter", password: PASSWORD, requestOk: true }, LOCAL_ENV);
    expect(r.allowed).toBe(true);
    if (!r.allowed) return;
    await endDemoSession(db, r.userAccountId);
    await expect(loadActor(db, { uaid: r.userAccountId, eid: r.employeeId, sv: r.sessionVersion })).rejects.toThrow();
    await db.userAccount.update({ where: { id: r.userAccountId }, data: { status: "disabled" } });
    expect(await demoSignIn(db, { persona: "submitter", password: PASSWORD, requestOk: true }, LOCAL_ENV)).toEqual({ allowed: false, reason: "account_unavailable" });
    await db.userAccount.update({ where: { id: r.userAccountId }, data: { status: "active" } });
  });

  it("needs the demo data marker", async () => {
    await clearRateLimit();
    const marker = await db.companySetting.findUniqueOrThrow({ where: { key: "demo.seed" } });
    await db.companySetting.delete({ where: { key: "demo.seed" } });
    try {
      expect(await demoSignIn(db, { persona: "admin", password: PASSWORD, requestOk: true }, LOCAL_ENV)).toEqual({ allowed: false, reason: "not_seeded" });
    } finally {
      await db.companySetting.create({ data: { key: marker.key, value: marker.value as never } });
    }
  });
});

describe("local providers make no network calls", () => {
  it("capture mail, capture Teams, local mailbox and local directory stay on disk / in memory", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const dir = mkdtempSync(join(tmpdir(), "itsm-capture-"));
    try {
      await new CaptureMailSender(dir).send({ to: "a@netlink-demo.example.invalid", subject: "Hello", html: "<p>Hi</p>", text: "Hi" });
      await expect(new CaptureMailSender(dir).send({ to: "a+fail@netlink-demo.example.invalid", subject: "x", html: "", text: "" })).rejects.toThrow(/Simulated/);
      await new CaptureTeamsNotifier(dir).post("capture:TEAMS_WEBHOOK_SERVICE_DESK", { title: "New P1", facts: [["Priority", "P1"]], linkTitle: "Open", linkUrl: "http://localhost:3000/x" });
      await expect(new CaptureTeamsNotifier(dir).post("https://example.webhook.office.com/x", { title: "x", facts: [], linkTitle: "", linkUrl: "" })).rejects.toThrow();
      expect(readdirSync(join(dir, "mail"))).toHaveLength(1);
      expect(JSON.parse(readFileSync(join(dir, "teams", readdirSync(join(dir, "teams"))[0]), "utf8")).channel).toBe("TEAMS_WEBHOOK_SERVICE_DESK");

      mkdirSync(join(dir, "inbox"), { recursive: true });
      writeFileSync(join(dir, "inbox", "2026-01-01T00-00-00-000Z-abcd.json"), JSON.stringify({ from: "x@netlink-demo.example.invalid", subject: "Help", body: "Body" }));
      const box = new LocalMailbox(dir);
      const unread = await box.listUnread(10);
      expect(unread).toHaveLength(1);
      await box.markRead(unread[0].graphId);
      expect(await box.listUnread(10)).toHaveLength(0);
      await expect(box.markRead("../../etc/passwd")).rejects.toThrow();

      const directory = new LocalDirectoryProvider();
      expect((await directory.delta(null)).changes.length).toBeGreaterThan(10);
      expect(await directory.getManagerOid(DEMO_PERSONAS[0].oid)).toBe(DEMO_PERSONAS[3].oid);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
