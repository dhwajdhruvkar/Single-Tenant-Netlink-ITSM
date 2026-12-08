# Local demonstration mode: how it is built and guarded

## Components
```
npm run dev  (scripts/dev.mjs)
 ├─ .env.local            created once, never modified (random secrets, local-only settings)
 ├─ PostgreSQL 17         already running | Docker (127.0.0.1/[::1]:5432) | portable (.local/postgres, 127.0.0.1)
 ├─ prisma migrate deploy + prisma/seed-reference.ts + prisma/seed-demo.ts
 ├─ next dev -H 127.0.0.1 -p 3000     ITSM_BIND_HOST=127.0.0.1
 └─ worker.ts                          jobs: notifications, SLA, auto-close, directory sync, e-mail intake
```

Each local option has a composition root (`src/platform/*.ts`). The production providers are unchanged and stay the default.

| Setting | Local value | Implementation | Default (production) |
|---|---|---|---|
| `AUTH_MODE` | `demo` | Credentials provider `local-demo` (`src/auth.ts`, `src/modules/identity/demoSignIn.ts`) | `entra` |
| `DIRECTORY_PROVIDER` | `local` | `LocalDirectoryProvider` (`src/modules/local/demoDirectory.ts`) | `graph` |
| `EMAIL_PROVIDER` | `capture` | `CaptureMailSender` | `noop` / `graph` |
| `TEAMS_PROVIDER` | `capture` | `CaptureTeamsNotifier`; a group's webhook setting name becomes `capture:<NAME>`, and no URL is read | `webhook` |
| `EMAIL_INTAKE_PROVIDER` | `local` | `LocalMailbox` (`.local/capture/inbox`) | `graph` |

## Fail-closed guard (`src/platform/localOnly.ts`)
The guard reads the raw environment, so the schema default `APP_ENV=local` does **not** count. Every condition must hold:

- `APP_ENV=local` is set explicitly.
- `NODE_ENV` is not `production`. A `next build` / `next start` production server never offers demo sign-in.
- No hosting-platform variable is set: `VERCEL*`, `K_SERVICE`, `KUBERNETES_SERVICE_HOST`, `WEBSITE_SITE_NAME`, `AWS_LAMBDA_FUNCTION_NAME`, `RENDER`, `FLY_APP_NAME`, `RAILWAY_ENVIRONMENT`, `HEROKU_APP_NAME`, `NETLIFY` and others.
- The `DATABASE_URL` host is loopback and the database is `itsm_dev`. A `?host=` override is treated as the host.
- `APP_BASE_URL` is `http://` on a loopback host.
- `ITSM_BIND_HOST`, when set, is loopback.
- No production indicator is present: `TRUST_PROXY_HEADERS`, S3 or Azure storage, Graph or SMTP mail, or real Teams webhooks.

**Where it is enforced:**

| Layer | Check |
|---|---|
| Configuration (`parseConfig`) | Every local-only value is refused unless `APP_ENV=local`. Demo mode needs `DEMO_LOGIN_PASSWORD` (16+ characters) and `AUTH_SECRET`, and refuses `TRUST_PROXY_HEADERS`. |
| Start-up (`instrumentation-node.ts`, `worker.ts`) | Any local-only setting with a failing guard stops the process. |
| Auth.js setup | `AUTH_MODE=demo` with a failing guard throws, so no sign-in is offered at all. The Credentials provider exists only when the guard passes. |
| Each sign-in request | The Host header must be loopback, and no `x-forwarded-*` / `forwarded` / `x-real-ip` header may name another host. |
| Each sign-in | Database rate limit (10 per 5 minutes), constant-time password comparison, an allow-list of persona keys mapped to fixed object ids, the demo-seed marker row, active and eligible account checks. Every attempt is audited (`auth.signin` / `auth.signin_denied` with method `local_demo`). |
| After sign-in | Ordinary session claims (`uaid`, `eid`, `sv`), then `loadActor` and RBAC on every request, exactly as for Microsoft sign-in. Sign-out bumps `sessionVersion`, so old cookies stop working. |
| Demo seed | Runs only when the guard passes. It also runs the normal "is this our database" check (`assertSafeDatabase`). |
| `/admin/local-demo` | Answers 404 unless local mode is configured, the guard passes and the request is loopback. It is also admin-only. |

## Network exposure
- The web server binds to 127.0.0.1.
- Docker publishes PostgreSQL on 127.0.0.1 and [::1] only.
- The portable PostgreSQL uses `listen_addresses=127.0.0.1` with no Unix socket. Its local user `itsm`/`itsm` is reachable only from this machine and guards synthetic data only.

## Vercel references in the code (classification)
| Reference | Status |
|---|---|
| `infra/vercel.cron.json` | Inactive template, kept for the optional Phase 13 (owner approval needed). Not used locally or on the VM. |
| `next.config.mjs` `isVercelBuild` | Picks `standalone` output everywhere except a Vercel build. Harmless locally. |
| `src/platform/clientIp.ts` `VERCEL=1` | Trusts forwarded IP headers only on Vercel. Locally the variable is absent, and its presence would disable local mode anyway. |
| `src/modules/attachments/validation.ts` | 4 MB cap on Vercel or with database storage. Locally, local disk storage is used. |
| `src/app/api/internal/jobs/run/route.ts` comment | The endpoint works with any scheduler. Locally the worker runs the jobs. |

None of these makes the local demo depend on Vercel.
