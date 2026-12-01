// Shared helpers for the k6 scenarios. Run against a LOCAL or STAGING stack with synthetic data only, never production.
//
//   TOKENS=path/to/tokens.json BASE=http://localhost:3000 k6 run tests/load/agent-queue.js
//
// tokens.json: { "agents": [sessionCookie...], "managers": [...], "employees": [{ "token": "...", "ref": "INC0000042" }...] }
// Session cookies are minted with next-auth/jwt encode() for seeded accounts (there is no test-only sign-in in the app); see docs/modules/hardening.md.
import { SharedArray } from "k6/data";

export const BASE = __ENV.BASE || "http://localhost:3000";
const raw = new SharedArray("tokens", () => [JSON.parse(open(__ENV.TOKENS || "./tokens.json"))]);
export const tokens = raw[0];
export const pick = (a) => a[Math.floor(Math.random() * a.length)];
export const cookie = (t) => ({ Cookie: `authjs.session-token=${t}`, Origin: BASE, "Content-Type": "application/json" });
