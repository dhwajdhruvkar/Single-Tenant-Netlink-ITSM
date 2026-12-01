import NextAuth from "next-auth";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { authConfig } from "@/auth.config";
import { buildCsp, newNonce } from "@/platform/http/csp";
import { blockedByMaintenance, isMaintenanceOn, MAINTENANCE_RETRY_SECONDS } from "@/platform/http/maintenance";

// Next.js 16 proxy (formerly middleware). Edge-safe: it only checks that a session exists. Full account validation
// (active, session version, role) happens in requireActor() on every API call. It also issues the per-request CSP nonce.
const authProxy = NextAuth(authConfig).auth as unknown as (req: NextRequest, evt: NextFetchEvent) => Promise<Response | undefined>;

export async function proxy(req: NextRequest, evt: NextFetchEvent): Promise<Response> {
  const nonce = newNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV === "development", https: req.nextUrl.protocol === "https:" });
  // Read-only maintenance: anything that changes data (and sign-in) is refused before it reaches a handler.
  if (isMaintenanceOn() && blockedByMaintenance(req.method, req.nextUrl.pathname)) {
    const body = req.nextUrl.pathname.startsWith("/api/")
      ? Response.json({ error: { code: "maintenance", message: "The system is in read-only maintenance. Nothing was changed. Please try again in a few minutes." } }, { status: 503 })
      : new Response("The system is in read-only maintenance. Please try again in a few minutes.", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
    body.headers.set("Retry-After", String(MAINTENANCE_RETRY_SECONDS));
    body.headers.set("Content-Security-Policy", csp);
    return body;
  }
  const result = await authProxy(req, evt);

  // Redirects and 401s from the auth check just get the header.
  if (result && result.headers.get("x-middleware-next") !== "1") {
    result.headers.set("Content-Security-Policy", csp);
    return result;
  }
  // Allowed through: hand the nonce to Next (it reads it from the request's CSP header) and keep any cookies the auth layer set.
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  for (const c of result?.headers.getSetCookie() ?? []) res.headers.append("Set-Cookie", c);
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
