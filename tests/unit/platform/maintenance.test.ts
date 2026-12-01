import { describe, expect, it } from "vitest";
import { withApi } from "@/platform/http/handler";
import { blockedByMaintenance, isMaintenanceOn } from "@/platform/http/maintenance";

describe("read-only maintenance rules", () => {
  it.each([["true", true], ["1", true], ["TRUE", true], ["false", false], ["0", false], ["", false], [undefined, false], ["yes", false]])("MAINTENANCE_MODE=%s -> %s", (v, on) => expect(isMaintenanceOn({ MAINTENANCE_MODE: v })).toBe(on));
  it.each([
    ["GET", "/my/tickets", false], ["GET", "/api/tickets", false], ["HEAD", "/api/me", false], ["OPTIONS", "/api/tickets", false],
    ["POST", "/api/tickets/self", true], ["PATCH", "/api/tickets/INC1", true], ["PUT", "/api/admin/change-settings", true], ["DELETE", "/api/attachments/x", true],
    ["post", "/api/tickets/self", true], // method case does not matter
    ["GET", "/api/auth/callback/microsoft-entra-id", true], // sign-in writes the sign-in record
    ["POST", "/api/auth/signout", true], ["GET", "/api/internal/jobs/run", true], ["POST", "/api/internal/jobs/run", true],
    ["GET", "/api/health", false], ["GET", "/api/ready", false], ["POST", "/api/health", false],
  ])("%s %s -> blocked: %s", (m, p, blocked) => expect(blockedByMaintenance(m, p)).toBe(blocked));
});

describe("withApi in maintenance mode", () => {
  const run = async (method: string, on: boolean) => {
    const prev = process.env.MAINTENANCE_MODE;
    process.env.MAINTENANCE_MODE = on ? "true" : "false";
    try {
      let reached = false;
      const h = withApi(async () => { reached = true; return Response.json({ data: 1 }); }, { csrf: false });
      const res = await h(new Request("http://localhost:3000/api/x", { method }));
      return { res, reached };
    } finally {
      if (prev === undefined) delete process.env.MAINTENANCE_MODE; else process.env.MAINTENANCE_MODE = prev;
    }
  };
  it("refuses a change with 503, a Retry-After and a clear message, without running the handler", async () => {
    const { res, reached } = await run("POST", true);
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("300");
    expect((await res.json()).error).toMatchObject({ code: "maintenance" });
    expect(reached).toBe(false);
  });
  it("lets reads through, and everything through when off", async () => {
    expect((await run("GET", true)).res.status).toBe(200);
    expect((await run("POST", false)).res.status).toBe(200);
  });
});
