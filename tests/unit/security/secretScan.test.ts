import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A fast local secrets scan over every tracked file (CI additionally runs gitleaks over the full history). It exists so a leaked key fails
// `npm test` on the developer's machine, before a push.

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const text = tracked.filter((f) => !/\.(png|jpe?g|gif|ico|woff2?|pdf|zip|lock)$|package-lock\.json$/.test(f) && f !== "tests/unit/security/secretScan.test.ts");

const RULES: [string, RegExp][] = [
  ["private key", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ["AWS access key id", /\bAKIA[0-9A-Z]{16}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["JSON web token", /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/],
  ["Azure storage key", /AccountKey=[A-Za-z0-9+/]{40,}={0,2}/],
  ["Azure AD client secret", /\b[A-Za-z0-9_~.-]{3}8Q~[A-Za-z0-9_~.-]{30,}/],
  ["database URL with a password for a remote host", /postgres(?:ql)?:\/\/[^:\s/@]+:[^@\s]{4,}@(?!localhost|127\.0\.0\.1|postgres\b|db\b|\$|\{|<)[a-z0-9.-]+/i],
  ["Neon API key", /\bnapi_[a-z0-9]{30,}\b/],
];

describe("secrets scan of tracked files", () => {
  it("scanned the repository", () => expect(text.length).toBeGreaterThan(200));
  it.each(RULES)("no %s", (name, re) => {
    const hits = text.filter((f) => { try { return re.test(readFileSync(f, "utf8")); } catch { return false; } });
    expect(hits, `${name} found in ${hits.join(", ")}`).toEqual([]);
  });
  it("no populated .env file is tracked", () => {
    expect(tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !/\.env\.(example|sample|template)$/.test(f))).toEqual([]);
  });
  it(".env.example carries no secret values", () => {
    const env = readFileSync(".env.example", "utf8");
    for (const k of ["AUTH_SECRET", "CRON_SECRET", "ENTRA_CLIENT_SECRET", "GRAPH_CLIENT_SECRET", "AZURE_STORAGE_KEY", "S3_SECRET_ACCESS_KEY"])
      expect(env, k).not.toMatch(new RegExp(`^${k}=\\S+`, "m"));
  });
});
