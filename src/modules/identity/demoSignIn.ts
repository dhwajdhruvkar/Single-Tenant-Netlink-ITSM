import { createHash, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { writeAudit } from "@/modules/audit/auditWriter";
import { checkLocalEnvironment, demoAuthEnabled, hasDemoSeedMarker } from "@/platform/localOnly";
import { dbRateLimiter } from "@/platform/rateLimit/dbRateLimit";
import { findDemoPersona } from "./demoPersonas";

// Demo sign-in (AUTH_MODE=demo, APP_ENV=local, loopback only). It does NOT create people or grant roles: it only signs in one of the
// synthetic personas that the demo seed created, through the same Employee/UserAccount rows, so every later request goes through the
// normal loadActor + RBAC path (account active, session version, eligibility, roles from the database).

export type DemoSignInResult =
  | { allowed: true; userAccountId: string; employeeId: string; sessionVersion: number }
  | { allowed: false; reason: "disabled" | "rate_limited" | "invalid" | "not_seeded" | "account_unavailable" };

const ATTEMPTS_PER_WINDOW = 10;
const WINDOW_SECONDS = 300;

/** Constant-time comparison of two strings of any length (hash both so lengths never leak). */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b) && given.length === expected.length;
}

export async function demoSignIn(
  db: PrismaClient,
  input: { persona: unknown; password: unknown; requestOk: boolean },
  env: Record<string, string | undefined> = process.env,
): Promise<DemoSignInResult> {
  // 1. every environment check, then the request check (loopback Host, no forwarded origin) the caller made
  if (!demoAuthEnabled(env) || !checkLocalEnvironment(env).ok || !input.requestOk) return { allowed: false, reason: "disabled" };

  // 2. one bucket for all demo sign-in attempts on this machine: there is only one person at the keyboard
  const limit = await dbRateLimiter(db).check({ key: "auth.demo_signin", limit: ATTEMPTS_PER_WINDOW, windowSeconds: WINDOW_SECONDS });
  if (!limit.allowed) {
    await audit(db, "auth.signin_denied", null, { method: "local_demo", reason: "rate_limited" });
    return { allowed: false, reason: "rate_limited" };
  }

  const persona = findDemoPersona(input.persona);
  const password = typeof input.password === "string" ? input.password : "";
  const ok = passwordMatches(password, env.DEMO_LOGIN_PASSWORD ?? "");
  if (!persona || !ok) {
    await audit(db, "auth.signin_denied", null, { method: "local_demo", reason: "invalid_credentials" });
    return { allowed: false, reason: "invalid" };
  }

  // 3. only data the demo seed loaded (marker row) and only the persona's own fixed object id
  if (!(await hasDemoSeedMarker(db))) return { allowed: false, reason: "not_seeded" };
  const employee = await db.employee.findUnique({ where: { entraObjectId: persona.oid }, include: { account: true } });
  if (!employee?.account || employee.account.status !== "active" || !employee.accountEnabled || !employee.isEligible || employee.directoryDeletedAt) {
    await audit(db, "auth.signin_denied", employee?.id ?? null, { method: "local_demo", reason: "account_unavailable" });
    return { allowed: false, reason: "account_unavailable" };
  }

  const account = await db.userAccount.update({ where: { id: employee.account.id }, data: { lastSignInAt: new Date() } });
  await audit(db, "auth.signin", employee.id, { method: "local_demo" }, account.id);
  return { allowed: true, userAccountId: account.id, employeeId: employee.id, sessionVersion: account.sessionVersion };
}

/** Demo sessions end for good at sign-out: bumping the session version makes any copy of the old cookie useless. */
export async function endDemoSession(db: PrismaClient, userAccountId: string): Promise<void> {
  await db.userAccount.update({ where: { id: userAccountId }, data: { sessionVersion: { increment: 1 } } });
}

function audit(db: PrismaClient, action: string, employeeId: string | null, changes: Record<string, unknown>, accountId?: string) {
  return writeAudit(db, {
    action,
    actorType: "user",
    actorEmployeeId: employeeId,
    entityType: accountId ? "user_account" : "external_identity",
    entityId: accountId ?? employeeId ?? "local_demo",
    changes,
  });
}
