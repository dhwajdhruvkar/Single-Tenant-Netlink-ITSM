# Running on a company server (Phase 16)

How to run the application on a company-managed server instead of Vercel. **Nothing here has been deployed to a company server**: it was verified with Docker on a development machine (see "What was verified"). Phases 12 and 13 (Neon, Vercel) are separate and still need the owner's written approval.

For the step-by-step setup of one VM with the company's PostgreSQL and Microsoft sign-in, see `vm-deployment.md`.

## 1. What you deploy
One image, two roles, plus a one-shot migrator (`Dockerfile`):

| Role | Image target | Command | Notes |
|---|---|---|---|
| web | `runtime` (default) | `APP_ROLE=web` (default) | Next.js on port 3000. Stateless: no sticky sessions. 1-2 replicas behind the reverse proxy |
| worker | `runtime` | `APP_ROLE=worker` | Replaces Vercel Cron: schedules, notifications, email, SLA sweeps, auto-close, directory sync, email intake. Run **one** (several are safe: jobs are claimed with `FOR UPDATE SKIP LOCKED`) |
| migrate | `migrate` | `prisma migrate deploy` | One-shot with the **migrator** database role. Never part of the running containers; the runtime image has no Prisma CLI and no migrator credentials |

`docker-compose.prod.example.yml` is a reviewed starting point (external PostgreSQL, read-only root filesystem, no capabilities, non-root uid 1001, health checks, log rotation). Build: `docker build -t netlink-itsm:<version> .` and `docker build --target migrate -t netlink-itsm-migrate:<version> .`.

## 2. PostgreSQL and roles
Company-provided PostgreSQL, **same major version as the source** (17 by default). Two roles: `itsm_migrator` (owns the schema; used only by the migrate job) and `itsm_app` (the running services). After every migration run `prisma/ops/app_role_grants.sql` as the migrator, then `prisma/ops/verify_app_role.sql` as the app role: it gives the app read/write on data, read-only on migration history, and **insert/select only on `AuditLog`**. The runtime `DATABASE_URL` is the app role; `DIRECT_URL` (the migrator) is given only to the migrate job.

## 3. Configuration (environment, injected from the company secret manager)
Same contract as everywhere (`.env.example`); the settings that matter on a server:

| Setting | Value |
|---|---|
| `APP_ENV` / `APP_BASE_URL` / `AUTH_URL` | `production` / `https://itsm.<company-domain>` (https required) |
| `AUTH_SECRET`, `CRON_SECRET` | 32+ random characters each (startup refuses shorter) |
| `ENTRA_*` | the production app registration; add `https://itsm.<company-domain>/api/auth/callback/microsoft-entra-id` as a redirect URI, remove any `*.vercel.app` URIs after cutover |
| `STORAGE_PROVIDER` | `s3` or `azure_blob` (not `database` at volume; not `local`, which is refused in production). See `docs/modules/storage-providers.md` |
| `TRUST_PROXY_HEADERS` | `1` **only** when the proxy overwrites `X-Forwarded-For` (client addresses are used for rate limiting and audit hashes) |
| `JOBS_INLINE_DISPATCH` | `false` once the worker runs (optional) |
| `MAINTENANCE_MODE` | `true` during a migration (see `database-migration.md`); otherwise `false` |
| Release 2 switches | `APPROVALS_ENABLED`, `CHANGES_ENABLED`, `EMAIL_INTAKE_ENABLED`, `TEAMS_NOTIFICATIONS_ENABLED`: all off until IT confirms their defaults |
The startup check refuses to run with missing or weak settings and lists every problem without printing any secret value.

## 4. Reverse proxy, network, TLS
- The proxy terminates TLS (company CA or ACME), sets `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`, and forwards only to the web container on `127.0.0.1:3000`. The app sends HSTS, a per-request-nonce CSP and the other security headers itself; the proxy must not strip them.
- Outbound allow-list: `login.microsoftonline.com`, `graph.microsoft.com`, the Teams webhook hosts if used (`logic.azure.com`, `webhook.office.com`, `powerplatform.com`), and the object-storage endpoint. The database must be reachable from both containers. Inbound: only through the proxy.
- A sign-in redirect may carry `callbackUrl=http://0.0.0.0:3000/...` (the server's bind address); this is harmless: only the path is ever used.

## 5. Monitoring and alerts
Logs are JSON lines on stdout (credentials redacted, no personal data) for the company log stack. Alert on:
- `GET /api/ready` failing (database unreachable or migrations unknown), and the worker health check failing (no heartbeat for 2 minutes);
- dead jobs: `SELECT count(*) FROM "Job" WHERE status = 'dead'` > 0;
- oldest queued job older than 5 minutes: `SELECT (now() AT TIME ZONE 'UTC') - min("runAfter") FROM "Job" WHERE status = 'queued' AND "runAfter" < (now() AT TIME ZONE 'UTC')`;
- the 5xx rate at the proxy; disk and database connection counts.
Response steps are in `docs/ops/incident-runbook.md`.

## 6. Scaling and sizing
A starting point (measure and adjust): web 1 CPU / 768 MB, worker 0.5 CPU / 512 MB. At the planned scale (2,000 employees, about 150 concurrent users, 200 tickets a day) the local load tests ran with large margins (`docs/modules/hardening.md`). The image is about 1.9 GB because it uses the full Node base image (OpenSSL for the Prisma engine without an apt step); a slimmer base is a later optimisation.

## 7. Order of events for a cutover
Follow `docs/ops/database-migration.md` (maintenance mode, dump, restore, grants, verify, storage copy, switch, smoke test). Keep the old environment read-only for a few days before archiving it.

## What was verified (and what was not)
Verified locally with Docker on a development machine: the image builds; the entrypoint refuses a wrong role (exit 64); the container runs as uid 1001 with a read-only filesystem, no capabilities and `no-new-privileges`; web answers `/api/health` and `/api/ready` and sends the security headers; the worker processes jobs, keeps its heartbeat fresh and stops cleanly on SIGTERM; `MAINTENANCE_MODE` refuses writes, sign-in and the cron endpoint with 503 and keeps reads and probes working; the migrate target applies all migrations to an empty database and is a no-op the second time; the compose file parses. **Not verified:** a deployment on a real company server, the company's PostgreSQL and secret manager, the reverse proxy and TLS, the company log and alerting stack, Entra sign-in from the company domain, and object storage other than the emulators.
