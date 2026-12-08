import { z } from "zod";

// Validated environment contract (docs/planning/IMPLEMENTATION_ROADMAP.md section 4).
// Variables used by later phases are declared here now (optional) so the contract lives in one place;
// production additionally requires the ones that must exist for a safe deployment.

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const intString = (def: number) =>
  z
    .string()
    .regex(/^\d+$/, "must be a non-negative integer")
    .default(String(def))
    .transform(Number);

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === "" ? undefined : v.trim()));

const guid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "must be a GUID");

const postgresUrl = z
  .string()
  .refine((v) => /^postgres(ql)?:\/\//i.test(v), "must be a postgresql:// URL");

const schema = z.object({
  APP_ENV: z.enum(["local", "test", "staging", "production"]).default("local"),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: postgresUrl,
  DIRECT_URL: postgresUrl.optional(),

  AUTH_SECRET: optionalString,
  AUTH_TRUST_HOST: bool.default(true),
  AUTH_URL: optionalString,
  ENTRA_TENANT_ID: guid.optional(),
  ENTRA_CLIENT_ID: guid.optional(),
  ENTRA_CLIENT_SECRET: optionalString,
  ENTRA_ROLE_AGENT: z.string().default("ITSM.Agent"),
  ENTRA_ROLE_MANAGER: z.string().default("ITSM.Manager"),
  ENTRA_ROLE_ADMIN: z.string().default("ITSM.Admin"),
  ENTRA_ROLE_SUBMITTER: z.string().default("ITSM.Submitter"),
  SESSION_MAX_AGE_HOURS: intString(8),
  // [OPEN] Whether agents may see all tickets regardless of queue. Default off (queue-scoped).
  AGENTS_VIEW_ALL_TICKETS: bool.default(false),

  GRAPH_TENANT_ID: guid.optional(),
  GRAPH_CLIENT_ID: guid.optional(),
  GRAPH_CLIENT_SECRET: optionalString,
  DIRECTORY_SYNC_ENABLED: bool.default(false),
  DIRECTORY_ELIGIBILITY_COMPANY_NAME: optionalString,
  // [OPEN] Comma-separated UPN prefixes that mark service/shared accounts, excluded from the directory.
  DIRECTORY_ELIGIBILITY_EXCLUDE_UPN_PREFIXES: z.string().default("svc-"),

  STORAGE_PROVIDER: z.enum(["local", "database", "s3", "azure_blob"]).default("database"),
  ATTACHMENT_MAX_BYTES: intString(4 * 1024 * 1024),
  // Rollback switch: false hides the UI and rejects uploads with 503.
  ATTACHMENTS_ENABLED: bool.default(true),
  STORAGE_LOCAL_DIR: z.string().default("./storage-local"),
  // S3 and S3-compatible storage (STORAGE_PROVIDER=s3). The bucket must exist. Leave S3_ENDPOINT out for AWS.
  S3_BUCKET: optionalString,
  S3_REGION: optionalString,
  S3_ENDPOINT: optionalString,
  S3_FORCE_PATH_STYLE: bool.default(false),
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_SSE: z.enum(["AES256", "aws:kms"]).optional(),
  // Azure Blob Storage (STORAGE_PROVIDER=azure_blob). The container must exist.
  AZURE_STORAGE_CONTAINER: optionalString,
  AZURE_STORAGE_CONNECTION_STRING: optionalString,
  AZURE_STORAGE_ACCOUNT: optionalString,
  AZURE_STORAGE_KEY: optionalString,
  /** Phase 16: when true every request that changes data answers 503 (used during a database or storage migration; reads keep working). */
  MAINTENANCE_MODE: bool.default(false),
  ATTACHMENT_REQUIRE_CLEAN_SCAN: bool.default(false),

  EMAIL_PROVIDER: z.enum(["noop", "graph", "smtp", "capture"]).default("noop"),
  SUPPORT_MAILBOX: optionalString,
  /** Release 2 (15.2) [OPEN]: tickets in categories flagged "needs approval" wait for the requester's manager. Off by default. */
  APPROVALS_ENABLED: bool.default(false),
  /** Release 2 (15.3) [OPEN]: change requests, CAB approval and the change calendar. Off by default. */
  CHANGES_ENABLED: bool.default(false),
  /** Release 2 (15.4) [EXTERNAL]: turn mail sent to SUPPORT_MAILBOX into tickets and replies. Needs Graph Mail.ReadWrite on that mailbox only. Off by default. */
  EMAIL_INTAKE_ENABLED: bool.default(false),
  TEAMS_NOTIFICATIONS_ENABLED: bool.default(false),
  /** [OPEN] Comma-separated host suffixes a Teams webhook URL may use. Default: logic.azure.com, webhook.office.com, powerplatform.com. */
  TEAMS_WEBHOOK_ALLOWED_HOSTS: optionalString,
  /** [OPEN] Whether channel posts include the ticket subject (default off: reference, priority and a link only). */
  TEAMS_INCLUDE_SUBJECT: bool.default(false),

  /**
   * Local demonstration environment (docs/demo/local-demo.md). Every option below other than the defaults is refused unless APP_ENV is local,
   * and is checked again at run time by src/platform/localOnly.ts (loopback host, local itsm_dev database, no deployment platform).
   *  - AUTH_MODE: "entra" (default, Microsoft sign-in only) or "demo" (synthetic personas with a machine-generated password, local only).
   *  - DIRECTORY_PROVIDER / TEAMS_PROVIDER / EMAIL_INTAKE_PROVIDER "local"/"capture" and EMAIL_PROVIDER "capture" keep everything on this
   *    machine: messages are written to LOCAL_CAPTURE_DIR instead of being sent.
   */
  AUTH_MODE: z.enum(["entra", "demo"]).default("entra"),
  DEMO_LOGIN_PASSWORD: optionalString,
  DIRECTORY_PROVIDER: z.enum(["graph", "local"]).default("graph"),
  TEAMS_PROVIDER: z.enum(["webhook", "capture"]).default("webhook"),
  EMAIL_INTAKE_PROVIDER: z.enum(["graph", "local"]).default("graph"),
  LOCAL_CAPTURE_DIR: z.string().default("./.local/capture"),

  CRON_SECRET: optionalString,
  JOBS_INLINE_DISPATCH: bool.default(true),
  WORKER_POLL_MS: intString(15000),
  APP_ROLE: z.enum(["web", "worker"]).default("web"),

  TRUST_PROXY_HEADERS: bool.default(false),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type AppConfig = z.infer<typeof schema>;

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

const PRODUCTION_REQUIRED = [
  "AUTH_SECRET",
  "ENTRA_TENANT_ID",
  "ENTRA_CLIENT_ID",
  "ENTRA_CLIENT_SECRET",
  "CRON_SECRET",
] as const;

/** Parse and validate an environment. Throws ConfigError listing every problem (never secret values). */
export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const result = schema.safeParse(env);
  const problems: string[] = [];
  if (!result.success) {
    for (const issue of result.error.issues) {
      problems.push(`${issue.path.join(".") || "(root)"}: ${issue.message}`);
    }
    throw new ConfigError(problems);
  }
  const cfg = result.data;

  if (cfg.EMAIL_PROVIDER === "graph") {
    if (!cfg.SUPPORT_MAILBOX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.SUPPORT_MAILBOX)) problems.push("SUPPORT_MAILBOX: a valid email address is required when EMAIL_PROVIDER is graph");
    for (const key of ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET"] as const) {
      if (!cfg[key]) problems.push(`${key}: required when EMAIL_PROVIDER is graph`);
    }
  }
  if (cfg.STORAGE_PROVIDER === "s3") {
    if (!cfg.S3_BUCKET) problems.push("S3_BUCKET: required when STORAGE_PROVIDER is s3");
    if (!cfg.S3_REGION && !cfg.S3_ENDPOINT) problems.push("S3_REGION: required when STORAGE_PROVIDER is s3 (or set S3_ENDPOINT for an S3-compatible service)");
    if (Boolean(cfg.S3_ACCESS_KEY_ID) !== Boolean(cfg.S3_SECRET_ACCESS_KEY)) problems.push("S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY: set both, or neither to use the host's own credentials");
    if (cfg.S3_ENDPOINT && !/^https?:\/\//.test(cfg.S3_ENDPOINT)) problems.push("S3_ENDPOINT: must be an http(s) URL");
  }
  if (cfg.STORAGE_PROVIDER === "azure_blob") {
    if (!cfg.AZURE_STORAGE_CONTAINER) problems.push("AZURE_STORAGE_CONTAINER: required when STORAGE_PROVIDER is azure_blob");
    if (!cfg.AZURE_STORAGE_CONNECTION_STRING && !(cfg.AZURE_STORAGE_ACCOUNT && cfg.AZURE_STORAGE_KEY)) problems.push("AZURE_STORAGE_CONNECTION_STRING, or AZURE_STORAGE_ACCOUNT and AZURE_STORAGE_KEY: required when STORAGE_PROVIDER is azure_blob");
  }
  // Local-only options: refused unless the environment explicitly says APP_ENV=local (the schema default does not count).
  const localOnly: string[] = [];
  if (cfg.AUTH_MODE === "demo") localOnly.push("AUTH_MODE=demo");
  if (cfg.DIRECTORY_PROVIDER === "local") localOnly.push("DIRECTORY_PROVIDER=local");
  if (cfg.TEAMS_PROVIDER === "capture") localOnly.push("TEAMS_PROVIDER=capture");
  if (cfg.EMAIL_INTAKE_PROVIDER === "local") localOnly.push("EMAIL_INTAKE_PROVIDER=local");
  if (cfg.EMAIL_PROVIDER === "capture") localOnly.push("EMAIL_PROVIDER=capture");
  if (localOnly.length && env.APP_ENV !== "local") problems.push(`${localOnly.join(", ")}: only allowed when APP_ENV is local`);
  if (cfg.AUTH_MODE === "demo") {
    if (!cfg.DEMO_LOGIN_PASSWORD || cfg.DEMO_LOGIN_PASSWORD.length < 16) problems.push("DEMO_LOGIN_PASSWORD: required (at least 16 characters) when AUTH_MODE is demo");
    if (!cfg.AUTH_SECRET || cfg.AUTH_SECRET.length < 32) problems.push("AUTH_SECRET: required (at least 32 characters) when AUTH_MODE is demo");
    if (cfg.TRUST_PROXY_HEADERS) problems.push("TRUST_PROXY_HEADERS: must be false when AUTH_MODE is demo (demo sign-in is for this machine only)");
  }
  if (cfg.APP_ENV === "production" || cfg.APP_ENV === "staging") {
    for (const key of PRODUCTION_REQUIRED) {
      if (!cfg[key]) problems.push(`${key}: required when APP_ENV is ${cfg.APP_ENV}`);
    }
    if (cfg.AUTH_SECRET && cfg.AUTH_SECRET.length < 32) problems.push("AUTH_SECRET: must be at least 32 characters");
    if (cfg.CRON_SECRET && cfg.CRON_SECRET.length < 32) problems.push("CRON_SECRET: must be at least 32 characters");
    if (!cfg.APP_BASE_URL.startsWith("https://")) problems.push("APP_BASE_URL: must be https:// outside local/test");
    if (cfg.STORAGE_PROVIDER === "local") problems.push("STORAGE_PROVIDER: 'local' is for development only");
  }
  if (problems.length) throw new ConfigError(problems);
  return cfg;
}

let cached: AppConfig | undefined;

/** Fail-fast config loader (memoised). */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  if (env === process.env && cached) return cached;
  const cfg = parseConfig(env);
  if (env === process.env) cached = cfg;
  return cfg;
}

/** Test helper. */
export function resetConfigCache(): void {
  cached = undefined;
}
