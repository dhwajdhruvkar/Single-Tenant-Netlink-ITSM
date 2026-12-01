import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.resetModules(); vi.doUnmock("@/platform/config/env"); });

async function withFlag(enabled: boolean) {
  vi.resetModules();
  vi.doMock("@/platform/config/env", () => ({ loadConfig: () => ({ CHANGES_ENABLED: enabled }) }));
  return import("@/platform/http/featureFlags");
}

describe("Release 2 feature switches", () => {
  it("a switched-off feature answers 404, exactly like a route that does not exist", async () => {
    const { assertChangesEnabled } = await withFlag(false);
    expect(() => assertChangesEnabled()).toThrowError(expect.objectContaining({ status: 404, code: "not_found" }));
  });
  it("a switched-on feature passes", async () => {
    const { assertChangesEnabled } = await withFlag(true);
    expect(() => assertChangesEnabled()).not.toThrow();
  });
  it("every change-management route checks the switch first", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : n === "route.ts" ? [p] : []; });
    const files = [...walk(join(process.cwd(), "src/app/api/changes")), join(process.cwd(), "src/app/api/admin/change-settings/route.ts")];
    expect(files.length).toBeGreaterThanOrEqual(6);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      const handlers = [...src.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = withApi\(async[^{]*\{([\s\S]*?)\n\}\);/g)];
      expect(handlers.length, f).toBeGreaterThan(0);
      for (const h of handlers) expect(h[2].trimStart().startsWith("assertChangesEnabled();"), `${f} ${h[1]}`).toBe(true);
    }
  });
});
