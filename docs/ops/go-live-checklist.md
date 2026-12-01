# Go-live checklist

Source: `docs/planning/INFRASTRUCTURE_AND_DEPLOYMENT.md` section 6. Status key: **Done here** = verified in this repository on local Docker Postgres; **Pending** = needs something outside the repository
(`[EXTERNAL]`) or the owner's written approval (Phases 12 and 13). Nothing is ticked that has not been observed. Initial and date each line when it is completed for real.

| # | Item | Status | Evidence / what is needed | Initials, date |
|---|---|---|---|---|
| 1 | Entra production app registration exists; roles assigned; assignment required; CA policies applied | Pending `[EXTERNAL]` | Company IT. Values: INFRASTRUCTURE_AND_DEPLOYMENT section 3. Manual check: `docs/testing/entra-checklist.md` | |
| 2 | Graph admin consent granted; mailbox scope restriction verified (sending from another mailbox fails) | Pending `[EXTERNAL]` | Checklist row 10. The app sends only from `SUPPORT_MAILBOX`; the restriction itself is Entra/Exchange policy | |
| 3 | Neon `main` protected; migrations applied and verified; grants applied; backup/snapshot schedule set | Pending, **Phase 12 approval gate** | Migrations 0001-0004 deploy cleanly on an empty database and show no drift (CI and local). `prisma/ops/app_role_grants.sql` and `verify_app_role.sql` were verified on scratch roles locally, and the app ran as `itsm_app`. Applying them to Neon needs the owner's written approval | |
| 4 | Production env vars complete; env check passes; no migrator `DIRECT_URL` in the runtime | Pending | The env check refuses missing or short secrets (`src/platform/config/env.ts`, unit-tested). Production values do not exist yet. Check Vercel runtime scope has no `DIRECT_URL` | |
| 5 | Cron or the worker is running; the queue drains; no dead jobs | Pending (**Phase 13**) | Locally: worker drained 5,000 notifications plus emails in about 40 s with no dead jobs; schedules fire. Re-check on the real environment with the SQL in `docs/ops/incident-runbook.md` | |
| 6 | Reference data loaded (categories, groups, SLA, calendar, holidays) as confirmed by IT | Pending `[OPEN]` | Admin screens exist. SLA targets and calendars are company decisions and are never invented in code | |
| 7 | Directory sync complete; employee count matches IT's expectation | Pending `[EXTERNAL]` | Needs Graph credentials. Sync logic is tested against a fake provider and Graph request/throttle behaviour with mocks | |
| 8 | UAT signed off; security suite green; load test meets targets | Partly | Security suite green (see readiness report). Load targets met locally with the Node harness, not k6 and not on staging. **UAT not done** (`docs/testing/uat-scripts.md`) | |
| 9 | Original `netlink-support` project and database verified unchanged | Pending | Compare the Git repo link and last deployment before and after Phase 13. This repository never touched it | |
| 10 | Incident runbook reviewed by the on-call team | Written, not reviewed | `docs/ops/incident-runbook.md` | |
| 11 | Restore tested | Pending | Run a restore into a scratch Neon branch/database and record the time taken | |
| 12 | Open `[OPEN]` decisions confirmed or consciously accepted | Pending | List in `docs/ops/readiness-report.md` section 4 | |

**Go-live decision:** the owner decides, after items 1-12 are done and the readiness report is signed. A green build is not production readiness.

## If the application will run on a company server (Phase 16)
| # | Item | Status | Evidence / what is needed |
|---|---|---|---|
| S1 | Company PostgreSQL with `itsm_migrator` and `itsm_app`, same major version; grants applied and verified | Pending `[EXTERNAL]` | `prisma/ops/app_role_grants.sql`, `verify_app_role.sql` (rehearsed locally) |
| S2 | Image built and running as web + worker, read-only filesystem, health checks green | Pending | Verified locally: `docs/ops/company-server.md` |
| S3 | Object storage bucket/container with versioning; `STORAGE_PROVIDER` set; attachments migrated and verified | Pending `[EXTERNAL]` | `scripts/migrate-storage.ts`; tested against emulators only |
| S4 | Reverse proxy, TLS, `TRUST_PROXY_HEADERS` only if the proxy overwrites `X-Forwarded-For`; Entra redirect URI for the company hostname | Pending `[EXTERNAL]` | `docs/ops/company-server.md` section 4 |
| S5 | Database migration rehearsed on a copy with real timings; cutover window agreed | Pending | `docs/ops/database-migration.md` |
| S6 | Backups, PITR and a restore drill done; RPO/RTO agreed | Pending `[OPEN]` | `docs/ops/disaster-recovery.md` |
| S7 | Break-glass procedure approved by the IT manager; migrator credentials stored and access-controlled | Pending | `docs/ops/break-glass-admin.md` |
| S8 | Monitoring and alerts in the company stack (ready, worker heartbeat, dead jobs, queue age, 5xx) | Pending `[EXTERNAL]` | `docs/ops/company-server.md` section 5 |
