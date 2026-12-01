import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Static inventory of every API route. A new route that is not guarded (or not explicitly listed as public) fails this test.

const API = join(process.cwd(), "src/app/api");
function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? routes(p) : n === "route.ts" ? [p] : [];
  });
}
const files = routes(API).sort();
const rel = (f: string) => relative(API, f).replace(/\\/g, "/");

/** Public on purpose, each with the reason. Everything else must authenticate with requireActor/requireMutator. */
const PUBLIC: Record<string, string> = {
  "health/route.ts": "liveness probe, returns no data",
  "ready/route.ts": "readiness probe, returns only ok/not ok",
  "auth/[...nextauth]/route.ts": "Auth.js sign-in/callback/sign-out endpoints",
  "internal/jobs/run/route.ts": "cron endpoint, protected by the CRON_SECRET bearer check (cronAuth)",
};

interface Handler { method: string; body: string }
function handlers(src: string): Handler[] {
  const re = /^export (?:const|async function) (GET|POST|PUT|PATCH|DELETE)\b/gm;
  const hits = [...src.matchAll(re)];
  return hits.map((m, i) => ({ method: m[1], body: src.slice(m.index!, hits[i + 1]?.index ?? src.length) }));
}

describe("API route inventory", () => {
  it("finds the routes (guards against the scan silently matching nothing)", () => {
    expect(files.length).toBeGreaterThanOrEqual(30);
    for (const p of Object.keys(PUBLIC)) expect(files.map(rel), p).toContain(p);
  });

  it.each(files.map((f) => [rel(f), f] as const))("%s is guarded", (name, file) => {
    const src = readFileSync(file, "utf8");
    if (PUBLIC[name]) {
      if (name.startsWith("internal/")) expect(src, "cron endpoint must check the secret").toMatch(/cronAuth|requireCron|assertCron/);
      return;
    }
    const hs = handlers(src);
    expect(hs.length, "route exports no handler").toBeGreaterThan(0);
    for (const h of hs) {
      expect(h.body, `${name} ${h.method} must use withApi`).toContain("withApi(");
      expect(h.body, `${name} ${h.method} must authenticate`).toMatch(/requireActor\(|requireMutator\(/);
      if (h.method !== "GET") {
        expect(h.body, `${name} ${h.method} must be rate limited`).toMatch(/requireMutator\(|enforceRateLimit\(/);
        expect(h.body, `${name} ${h.method} must not disable the CSRF origin check`).not.toMatch(/csrf:\s*false/);
      }
    }
  });

  it("every admin route checks its permission before reading the body (no 400 for people who may not be there at all)", () => {
    for (const f of files.filter((x) => rel(x).startsWith("admin/")))
      for (const h of handlers(readFileSync(f, "utf8"))) expect(h.body, `${rel(f)} ${h.method}`).toMatch(/require(?:Actor|Mutator)\([^)]*"config\.(?:manage|group_membership)"[,)]/);
  });

  it("no route reads identity or role from the request (headers, cookies, body, query)", () => {
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, rel(f)).not.toMatch(/requesterEmployeeId\s*:\s*(body|input|data)\./);
      expect(src, rel(f)).not.toMatch(/headers\.get\(["'](x-user|x-role|x-employee|x-actor)/i);
    }
  });

  it("only the cron endpoint opts out of the CSRF origin check", () => {
    const off = files.filter((f) => /csrf:\s*false/.test(readFileSync(f, "utf8"))).map(rel);
    expect(off).toEqual(["internal/jobs/run/route.ts"]);
  });

  it("every route exports a runtime and is not statically cached", () => {
    for (const f of files) {
      if (rel(f).startsWith("auth/")) continue;
      const src = readFileSync(f, "utf8");
      expect(src, rel(f)).toMatch(/export const dynamic = "force-dynamic"|export const runtime = "nodejs"/);
    }
  });
});
