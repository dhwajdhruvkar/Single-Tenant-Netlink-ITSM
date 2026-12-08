// Fail-closed guard for the local demonstration environment (docs/demo/local-demo.md, docs/ops/local-architecture.md).
//
// Demo sign-in, the demo seed, the capture providers and the local preview pages all call this. Every check must pass; any doubt refuses.
// It reads the RAW environment (not the parsed config), so a schema default such as APP_ENV=local never counts as "explicitly local".

export const DEMO_SEED_MARKER = "demo.seed";
export const LOCAL_DB_NAME = "itsm_dev";

/** Environment variables that mean "this is running on a hosting platform", never on a developer's own machine. */
export const DEPLOYMENT_MARKERS = [
  "VERCEL", "VERCEL_ENV", "VERCEL_URL", "NOW_REGION", "K_SERVICE", "KUBERNETES_SERVICE_HOST", "WEBSITE_SITE_NAME", "WEBSITE_INSTANCE_ID",
  "AWS_LAMBDA_FUNCTION_NAME", "AWS_EXECUTION_ENV", "ECS_CONTAINER_METADATA_URI", "RENDER", "FLY_APP_NAME", "RAILWAY_ENVIRONMENT",
  "HEROKU_APP_NAME", "NETLIFY", "CF_PAGES", "GAE_SERVICE", "FUNCTION_TARGET",
] as const;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "::ffff:127.0.0.1", "[::ffff:127.0.0.1]"]);

export function isLoopbackHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase();
  let bare: string;
  if (h.startsWith("[")) bare = h.slice(0, h.indexOf("]") + 1); // "[::1]:3000"
  else if ((h.match(/:/g) ?? []).length > 1) bare = h; // a bare IPv6 address has no port
  else bare = h.replace(/:\d+$/, ""); // "localhost:3000"
  return LOOPBACK_HOSTS.has(bare);
}

export interface LocalCheck {
  ok: boolean;
  /** Short machine-readable reasons; never contain secret values. */
  problems: string[];
}

/** Static checks: the environment alone. Used at start-up, by the seed and before any request-level check. */
export function checkLocalEnvironment(env: Record<string, string | undefined> = process.env): LocalCheck {
  const problems: string[] = [];
  if (env.APP_ENV !== "local") problems.push("app_env_not_local");
  if (env.NODE_ENV === "production") problems.push("node_env_production");
  for (const k of DEPLOYMENT_MARKERS) if (env[k] !== undefined && env[k] !== "") problems.push(`deployment_marker:${k}`);
  if (env.TRUST_PROXY_HEADERS === "true" || env.TRUST_PROXY_HEADERS === "1") problems.push("trust_proxy_headers");
  if (env.STORAGE_PROVIDER === "s3" || env.STORAGE_PROVIDER === "azure_blob") problems.push("cloud_storage");
  if (env.EMAIL_PROVIDER === "graph" || env.EMAIL_PROVIDER === "smtp") problems.push("real_email_provider");
  if (env.TEAMS_NOTIFICATIONS_ENABLED === "true" && env.TEAMS_PROVIDER !== "capture") problems.push("real_teams_provider");

  const db = parseDbUrl(env.DATABASE_URL);
  if (!db) problems.push("database_url_invalid");
  else {
    if (!isLoopbackHost(db.host)) problems.push("database_not_loopback");
    if (db.name !== LOCAL_DB_NAME) problems.push("database_not_itsm_dev");
  }

  try {
    const base = new URL(env.APP_BASE_URL ?? "http://localhost:3000");
    if (base.protocol !== "http:" || !isLoopbackHost(base.hostname)) problems.push("app_base_url_not_loopback");
  } catch {
    problems.push("app_base_url_invalid");
  }
  // Set by scripts/dev.mjs to the address `next dev` listens on. When present it must be loopback.
  if (env.ITSM_BIND_HOST !== undefined && !isLoopbackHost(env.ITSM_BIND_HOST)) problems.push("bind_host_not_loopback");
  return { ok: problems.length === 0, problems };
}

/** True when the configuration asks for any local-only feature (demo sign-in or a capture/local provider). */
export function localOnlySettingsRequested(cfg: { AUTH_MODE: string; EMAIL_PROVIDER: string; TEAMS_PROVIDER: string; DIRECTORY_PROVIDER: string; EMAIL_INTAKE_PROVIDER: string }): boolean {
  return cfg.AUTH_MODE === "demo" || cfg.EMAIL_PROVIDER === "capture" || cfg.TEAMS_PROVIDER === "capture" || cfg.DIRECTORY_PROVIDER === "local" || cfg.EMAIL_INTAKE_PROVIDER === "local";
}

/** Demo sign-in is on only when AUTH_MODE=demo AND every static check passes. */
export function demoAuthEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AUTH_MODE === "demo" && checkLocalEnvironment(env).ok && Boolean(env.DEMO_LOGIN_PASSWORD && env.DEMO_LOGIN_PASSWORD.length >= 16);
}

/** Request-level check: the browser must have reached us on a loopback name, and nothing may claim a forwarded origin. */
export function checkLocalRequest(headers: { get(name: string): string | null }): LocalCheck {
  const problems: string[] = [];
  if (!isLoopbackHost(headers.get("host"))) problems.push("host_not_loopback");
  for (const h of ["x-forwarded-host", "x-forwarded-for", "forwarded", "x-real-ip"]) {
    const v = headers.get(h);
    // Next.js itself adds x-forwarded-host/-for for the connection it received; those are loopback for a local request.
    if (v && !v.split(",").every((part) => isLoopbackHost(part.trim()))) problems.push(`forwarded:${h}`);
  }
  return { ok: problems.length === 0, problems };
}

/** The demo data must have been loaded by the demo seed (a marker row) before demo personas may sign in. */
export async function hasDemoSeedMarker(db: { companySetting: { findUnique(args: { where: { key: string } }): Promise<{ value: unknown } | null> } }): Promise<boolean> {
  const row = await db.companySetting.findUnique({ where: { key: DEMO_SEED_MARKER } });
  return Boolean(row && typeof row.value === "object" && row.value !== null && (row.value as { synthetic?: unknown }).synthetic === true);
}

export function parseDbUrl(url: string | undefined): { host: string; name: string } | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!/^postgres(ql)?:$/i.test(u.protocol)) return null;
    const hostParam = u.searchParams.get("host"); // a socket path or override would bypass the host check
    if (hostParam) return { host: hostParam, name: decodeURIComponent(u.pathname.replace(/^\//, "")) };
    return { host: u.hostname, name: decodeURIComponent(u.pathname.replace(/^\//, "")) };
  } catch {
    return null;
  }
}
