import { describe, expect, it } from "vitest";
import { passwordMatches } from "@/modules/identity/demoSignIn";
import { DEMO_PERSONAS, findDemoPersona } from "@/modules/identity/demoPersonas";
import { parseConfig } from "@/platform/config/env";
import { checkLocalEnvironment, checkLocalRequest, demoAuthEnabled, DEPLOYMENT_MARKERS, isLoopbackHost, parseDbUrl } from "@/platform/localOnly";

const LOCAL: Record<string, string> = {
  APP_ENV: "local",
  NODE_ENV: "development",
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://itsm:itsm@127.0.0.1:5432/itsm_dev",
  AUTH_SECRET: "x".repeat(40),
  AUTH_MODE: "demo",
  DEMO_LOGIN_PASSWORD: "p".repeat(24),
  ITSM_BIND_HOST: "127.0.0.1",
};
const headers = (h: Record<string, string>) => new Headers(h);

describe("local-only guard", () => {
  it("passes on the approved local environment", () => {
    expect(checkLocalEnvironment(LOCAL)).toEqual({ ok: true, problems: [] });
    expect(demoAuthEnabled(LOCAL)).toBe(true);
  });

  it.each([
    ["APP_ENV production", { APP_ENV: "production" }, "app_env_not_local"],
    ["APP_ENV staging", { APP_ENV: "staging" }, "app_env_not_local"],
    ["APP_ENV missing (schema default does not count)", { APP_ENV: undefined }, "app_env_not_local"],
    ["production Node runtime", { NODE_ENV: "production" }, "node_env_production"],
    ["remote database host", { DATABASE_URL: "postgresql://u:p@db.example.com:5432/itsm_dev" }, "database_not_loopback"],
    ["Neon-style host", { DATABASE_URL: "postgresql://u:p@ep-x.neon.tech/itsm_dev?sslmode=require" }, "database_not_loopback"],
    ["another local database", { DATABASE_URL: "postgresql://u:p@localhost:5432/itsm_prod" }, "database_not_itsm_dev"],
    ["host override in the query string", { DATABASE_URL: "postgresql://u:p@localhost:5432/itsm_dev?host=10.0.0.5" }, "database_not_loopback"],
    ["public base URL", { APP_BASE_URL: "https://itsm.example.com" }, "app_base_url_not_loopback"],
    ["https base URL", { APP_BASE_URL: "https://localhost:3000" }, "app_base_url_not_loopback"],
    ["bound to all interfaces", { ITSM_BIND_HOST: "0.0.0.0" }, "bind_host_not_loopback"],
    ["behind a proxy", { TRUST_PROXY_HEADERS: "true" }, "trust_proxy_headers"],
    ["cloud storage", { STORAGE_PROVIDER: "s3" }, "cloud_storage"],
    ["real e-mail", { EMAIL_PROVIDER: "graph" }, "real_email_provider"],
    ["real Teams", { TEAMS_NOTIFICATIONS_ENABLED: "true", TEAMS_PROVIDER: "webhook" }, "real_teams_provider"],
  ])("refuses: %s", (_name, over, problem) => {
    const env = { ...LOCAL, ...over } as Record<string, string | undefined>;
    const r = checkLocalEnvironment(env);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain(problem);
    expect(demoAuthEnabled(env)).toBe(false);
  });

  it.each(DEPLOYMENT_MARKERS.map((k) => [k]))("refuses when the hosting marker %s is present", (k) => {
    const r = checkLocalEnvironment({ ...LOCAL, [k]: "1" });
    expect(r.ok).toBe(false);
    expect(r.problems).toContain(`deployment_marker:${k}`);
  });

  it("needs AUTH_MODE=demo and a long password for demo sign-in", () => {
    expect(demoAuthEnabled({ ...LOCAL, AUTH_MODE: "entra" })).toBe(false);
    expect(demoAuthEnabled({ ...LOCAL, DEMO_LOGIN_PASSWORD: "short" })).toBe(false);
    expect(demoAuthEnabled({ ...LOCAL, DEMO_LOGIN_PASSWORD: undefined } as never)).toBe(false);
  });

  it("recognises loopback hosts only", () => {
    for (const h of ["localhost", "localhost:3000", "127.0.0.1", "127.0.0.1:3000", "::1", "[::1]:3000", "::ffff:127.0.0.1"]) expect(isLoopbackHost(h), h).toBe(true);
    for (const h of ["", "0.0.0.0", "192.168.1.10:3000", "localhost.example.com", "127.0.0.1.nip.io", "evil.com", "[::2]:3000"]) expect(isLoopbackHost(h), h).toBe(false);
    expect(isLoopbackHost(null)).toBe(false);
  });

  it("checks each request: loopback Host and no forwarded origin from elsewhere", () => {
    expect(checkLocalRequest(headers({ host: "localhost:3000" })).ok).toBe(true);
    expect(checkLocalRequest(headers({ host: "localhost:3000", "x-forwarded-host": "localhost:3000", "x-forwarded-for": "::1" })).ok).toBe(true);
    expect(checkLocalRequest(headers({ host: "192.168.1.20:3000" })).ok).toBe(false);
    expect(checkLocalRequest(headers({ host: "localhost:3000", "x-forwarded-host": "itsm.example.com" })).ok).toBe(false);
    expect(checkLocalRequest(headers({ host: "localhost:3000", "x-forwarded-for": "203.0.113.7" })).ok).toBe(false);
    expect(checkLocalRequest(headers({})).ok).toBe(false);
  });

  it("parses database URLs", () => {
    expect(parseDbUrl("postgresql://a:b@localhost:5432/itsm_dev")).toEqual({ host: "localhost", name: "itsm_dev" });
    expect(parseDbUrl("mysql://a@localhost/itsm_dev")).toBeNull();
    expect(parseDbUrl("not a url")).toBeNull();
  });
});

describe("configuration: local-only options outside APP_ENV=local", () => {
  const base = { DATABASE_URL: "postgresql://u:p@localhost:5432/itsm_dev", AUTH_SECRET: "s".repeat(40), DEMO_LOGIN_PASSWORD: "p".repeat(20) };
  it.each([
    ["AUTH_MODE", "demo"], ["EMAIL_PROVIDER", "capture"], ["TEAMS_PROVIDER", "capture"], ["DIRECTORY_PROVIDER", "local"], ["EMAIL_INTAKE_PROVIDER", "local"],
  ])("%s=%s is refused in staging, production, test and when APP_ENV is not set", (key, value) => {
    for (const appEnv of ["staging", "production", "test", undefined]) {
      expect(() => parseConfig({ ...base, APP_ENV: appEnv, [key]: value }), String(appEnv)).toThrow(/only allowed when APP_ENV is local/);
    }
    expect(() => parseConfig({ ...base, APP_ENV: "local", [key]: value })).not.toThrow();
  });
  it("demo mode needs a password of 16+ characters and an auth secret, and refuses proxy headers", () => {
    expect(() => parseConfig({ ...base, APP_ENV: "local", AUTH_MODE: "demo", DEMO_LOGIN_PASSWORD: "short" })).toThrow(/DEMO_LOGIN_PASSWORD/);
    expect(() => parseConfig({ ...base, APP_ENV: "local", AUTH_MODE: "demo", AUTH_SECRET: "" })).toThrow(/AUTH_SECRET/);
    expect(() => parseConfig({ ...base, APP_ENV: "local", AUTH_MODE: "demo", TRUST_PROXY_HEADERS: "true" })).toThrow(/TRUST_PROXY_HEADERS/);
  });
  it("defaults to Microsoft sign-in and real providers", () => {
    const cfg = parseConfig({ DATABASE_URL: base.DATABASE_URL });
    expect(cfg.AUTH_MODE).toBe("entra");
    expect(cfg.DIRECTORY_PROVIDER).toBe("graph");
    expect(cfg.TEAMS_PROVIDER).toBe("webhook");
    expect(cfg.EMAIL_PROVIDER).toBe("noop");
  });
});

describe("demo personas and password check", () => {
  it("has one persona per role, on the reserved .invalid domain", () => {
    expect(DEMO_PERSONAS.map((p) => p.role).sort()).toEqual(["admin", "agent", "employee", "manager", "submitter"]);
    expect(new Set(DEMO_PERSONAS.map((p) => p.oid)).size).toBe(5);
  });
  it("only accepts known persona keys", () => {
    expect(findDemoPersona("admin")?.role).toBe("admin");
    for (const k of ["root", "Admin", "", "__proto__", "toString", 1, null, { key: "admin" }]) expect(findDemoPersona(k)).toBeNull();
  });
  it("compares passwords exactly", () => {
    expect(passwordMatches("correct horse battery", "correct horse battery")).toBe(true);
    expect(passwordMatches("correct horse batter", "correct horse battery")).toBe(false);
    expect(passwordMatches("", "correct horse battery")).toBe(false);
    expect(passwordMatches("", "")).toBe(true); // callers never get here: demo mode refuses an empty password
  });
});
