// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfig } from "@/platform/config/env";

const read = (file: string) =>
  Object.fromEntries(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );

describe("VM deployment env templates", () => {
  const template = read("docker/production.env.example");
  const filled = {
    ...template,
    APP_BASE_URL: "https://itsm.example.test", AUTH_URL: "https://itsm.example.test",
    DATABASE_URL: "postgresql://itsm_app:x@host.docker.internal:5432/netlink_itsm",
    AUTH_SECRET: "a".repeat(40), CRON_SECRET: "b".repeat(40),
    ENTRA_TENANT_ID: "11111111-1111-1111-1111-111111111111", ENTRA_CLIENT_ID: "22222222-2222-2222-2222-222222222222", ENTRA_CLIENT_SECRET: "placeholder",
  };

  it("passes the production startup check once the placeholders are filled in", () => {
    expect(parseConfig(filled)).toMatchObject({ APP_ENV: "production", STORAGE_PROVIDER: "database", TRUST_PROXY_HEADERS: true });
  });

  it("is refused while the placeholders are still there", () => {
    expect(() => parseConfig(template)).toThrow(/ENTRA_TENANT_ID/);
  });

  it("keeps the schema owner's credentials out of the running services", () => {
    expect(template.DIRECT_URL).toBeUndefined();
    expect(JSON.stringify(template)).not.toContain("itsm_migrator");
    expect(Object.keys(read("docker/migrate.env.example")).sort()).toEqual(["DATABASE_URL", "DIRECT_URL"]);
  });
});
