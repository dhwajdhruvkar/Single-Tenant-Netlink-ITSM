import { NoopTeamsNotifier } from "@/modules/notifications/providers/noopTeamsNotifier";
import { DEFAULT_ALLOWED_HOSTS, WebhookTeamsNotifier } from "@/modules/notifications/providers/webhookTeamsNotifier";
import type { TeamsNotifier } from "@/modules/notifications/teamsPorts";
import { loadConfig } from "@/platform/config/env";

// Composition root for Teams. A group stores only the NAME of the setting that holds its webhook URL (AssignmentGroup.teamsWebhookUrlRef);
// the URL itself lives in the environment (a secret), never in the database. Only names with this prefix are read, so a group setting can
// never be used to read some other environment variable (DATABASE_URL, AUTH_SECRET...).
export const WEBHOOK_REF = /^TEAMS_WEBHOOK_[A-Z0-9_]{1,50}$/;

export function resolveTeamsWebhook(ref: string | null | undefined, env: Record<string, string | undefined> = process.env): string | null {
  if (!ref || !WEBHOOK_REF.test(ref)) return null;
  const v = env[ref]?.trim();
  return v ? v : null;
}

export function teamsAllowedHosts(): string[] {
  const raw = loadConfig().TEAMS_WEBHOOK_ALLOWED_HOSTS;
  const list = raw ? raw.split(",").map((h) => h.trim()).filter(Boolean) : [];
  return list.length ? list : DEFAULT_ALLOWED_HOSTS;
}

export function getTeamsNotifier(): TeamsNotifier {
  return loadConfig().TEAMS_NOTIFICATIONS_ENABLED ? new WebhookTeamsNotifier({ allowedHosts: teamsAllowedHosts() }) : new NoopTeamsNotifier();
}

export function teamsDeps() {
  const cfg = loadConfig();
  return { enabled: () => cfg.TEAMS_NOTIFICATIONS_ENABLED, notifier: getTeamsNotifier, resolveWebhook: (ref: string) => resolveTeamsWebhook(ref), includeSubject: cfg.TEAMS_INCLUDE_SUBJECT };
}
