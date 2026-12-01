import { describe, expect, it } from "vitest";
import { buildCsp, newNonce } from "@/platform/http/csp";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `) || d === name);

describe("Content-Security-Policy", () => {
  const n = newNonce();
  const prod = buildCsp(n, { https: true });

  it("nonces are random, base64 and long enough", () => {
    expect(n).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(new Set(Array.from({ length: 50 }, newNonce)).size).toBe(50);
  });
  it("scripts need the nonce; no unsafe-inline or eval in production", () => {
    const s = directive(prod, "script-src")!;
    expect(s).toContain(`'nonce-${n}'`);
    expect(s).toContain("'strict-dynamic'");
    expect(s).not.toMatch(/unsafe-inline|unsafe-eval|\*|https?:/);
  });
  it("blocks plugins, framing, base-tag injection and foreign form posts", () => {
    expect(directive(prod, "object-src")).toBe("object-src 'none'");
    expect(directive(prod, "frame-ancestors")).toBe("frame-ancestors 'self'");
    expect(directive(prod, "base-uri")).toBe("base-uri 'self'");
    expect(directive(prod, "form-action")).toBe("form-action 'self' https://login.microsoftonline.com");
    expect(directive(prod, "default-src")).toBe("default-src 'self'");
    expect(directive(prod, "connect-src")).toBe("connect-src 'self'");
  });
  it("the only allowance for inline styling is style attributes", () => {
    expect(directive(prod, "style-src")).toBe(`style-src 'self' 'nonce-${n}'`);
    expect(directive(prod, "style-src-attr")).toBe("style-src-attr 'unsafe-inline'");
  });
  it("upgrade-insecure-requests only over https; unsafe-eval only in development", () => {
    expect(prod).toContain("upgrade-insecure-requests");
    expect(buildCsp(n)).not.toContain("upgrade-insecure-requests");
    expect(prod).not.toContain("unsafe-eval");
    expect(buildCsp(n, { dev: true })).toContain("'unsafe-eval'");
  });
});
