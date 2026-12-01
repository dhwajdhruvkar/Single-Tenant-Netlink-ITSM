import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { logger } from "@/platform/logging/logger";

// Logging policy: structured logger only, identifiers and counts only. People's names, addresses, ticket text and credentials are never logged.

const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []; });
const SRC = [...files(join(process.cwd(), "src")), join(process.cwd(), "worker.ts")];
const rel = (f: string) => relative(process.cwd(), f).replace(/\\/g, "/");

/** Every logger.<level>( ... ) call, from the opening parenthesis to its matching close. */
function loggerCalls(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/logger\.(?:debug|info|warn|error)\(/g)) {
    let depth = 1, i = m.index! + m[0].length;
    for (; i < src.length && depth > 0; i++) { if (src[i] === "(") depth++; else if (src[i] === ")") depth--; }
    out.push(src.slice(m.index!, i));
  }
  return out;
}

describe("logging policy", () => {
  it("scans something", () => expect(SRC.flatMap((f) => loggerCalls(readFileSync(f, "utf8"))).length).toBeGreaterThan(20));

  it("nothing writes to the console except the logger and the startup config failure", () => {
    const allowed = new Set(["src/platform/logging/logger.ts", "src/instrumentation-node.ts"]);
    for (const f of SRC) if (!allowed.has(rel(f))) expect(readFileSync(f, "utf8"), rel(f)).not.toMatch(/console\.(log|info|warn|error|debug|trace)\(/);
  });

  it("log calls never pass personal or content fields", () => {
    const personal = /[{,\s](email|mail|upn|userPrincipalName|displayName|givenName|surname|phone|subject|body|description|message|password|cookie|authorization|secret|token)\s*[:,}]/;
    for (const f of SRC) for (const call of loggerCalls(readFileSync(f, "utf8"))) expect(call, `${rel(f)}: ${call.slice(0, 90)}`).not.toMatch(personal);
  });

  it("the logger redacts credentials that slip into a value, a key or an error", () => {
    const lines: string[] = [];
    const spy = (s: unknown) => { lines.push(String(s)); return true; };
    const out = process.stdout.write, err = process.stderr.write;
    process.stdout.write = spy as never; process.stderr.write = spy as never;
    const log = console.log, ce = console.error, ci = console.info, cw = console.warn;
    console.log = console.error = console.info = console.warn = ((s: unknown) => { lines.push(String(s)); }) as never;
    try {
      logger.error("failed", { error: new Error("could not call https://graph.example/x?token=SECRETVALUE123 with Bearer abc.def.ghi"), password: "hunter2hunter2", nested: { clientSecret: "sh-sh-sh", url: "postgresql://itsm:s3cretpw@db.example.com/itsm" } });
    } finally { process.stdout.write = out; process.stderr.write = err; console.log = log; console.error = ce; console.info = ci; console.warn = cw; }
    const text = lines.join("\n");
    expect(text).toContain("failed");
    for (const secret of ["SECRETVALUE123", "abc.def.ghi", "hunter2hunter2", "sh-sh-sh", "s3cretpw"]) expect(text, secret).not.toContain(secret);
  });
});
