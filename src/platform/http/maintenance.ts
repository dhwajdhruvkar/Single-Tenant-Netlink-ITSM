import { AppError } from "@/platform/errors";

// MAINTENANCE_MODE (Phase 16): the app is read-only while a database or storage migration runs. Anything that would change data answers 503 with a
// Retry-After, reads keep working, and sign-in is paused (it writes the sign-in record). Checked both in the proxy (so nothing reaches a handler) and in
// withApi (so a route can never be reached some other way). Pure helpers so the rule is one place and unit-tested.

const READ_ONLY_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const isMaintenanceOn = (env: Record<string, string | undefined> = process.env) => ["true", "1"].includes((env.MAINTENANCE_MODE ?? "").toLowerCase());

/** Would this request change data, or sign someone in (which records the sign-in)? The health and readiness probes are always allowed. */
export function blockedByMaintenance(method: string, pathname: string): boolean {
  if (pathname === "/api/health" || pathname === "/api/ready") return false;
  if (!READ_ONLY_METHODS.has(method.toUpperCase())) return true;
  return pathname.startsWith("/api/auth/callback/") || pathname === "/api/internal/jobs/run";
}

export const MAINTENANCE_RETRY_SECONDS = 300;

export class MaintenanceError extends AppError {
  constructor() {
    super(503, "maintenance", "The system is in read-only maintenance. Nothing was changed. Please try again in a few minutes.");
  }
}
