import NextAuth from "next-auth";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { authConfig } from "@/auth.config";
import { buildCsp, newNonce } from "@/platform/http/csp";

// Next.js 16 proxy (formerly middleware). Edge-safe: it only checks that a session exists. Full account validation
// (active, session version, role) happens in requireActor() on every API call. It also issues the per-request CSP nonce.
const authProxy = NextAuth(authConfig).auth as unknown as (req: NextRequest, evt: NextFetchEvent) => Promise<Response | undefined>;

export async function proxy(req: NextRequest, evt: NextFetchEvent): Promise<Response> {
  const nonce = newNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV === "development", https: req.nextUrl.protocol === "https:" });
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
