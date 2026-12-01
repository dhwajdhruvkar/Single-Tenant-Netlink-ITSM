# Production readiness report (Phase 14)

Date of the test runs: 2026-12-01, branch `phase/14-readiness`, local Docker Postgres 17, Node 22. **Verdict: the application is feature-complete for Release 1 and well tested locally; it is NOT ready for production.**
Nothing has run against Neon, Vercel, a real Entra tenant, real mail, or real users. Phases 12 and 13 (cloud resources) need the owner's written approval, and UAT needs IT staff.

## 1. What was run and what passed
| Command | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm run lint` (zero warnings allowed) | clean |
| `npm run lint:migrations` | no unreviewed destructive statements |
| `npm test` (unit and component) | 52 files, **560 tests passed** |
| `npm run test:integration` (real Postgres) | 20 files, **395 tests passed** |
| `npm run test:e2e` (production build, real Chromium, local DB) | **14 tests passed**, run twice with the same result |
| `npm audit --omit=dev`, `npm audit --audit-level=high` | 0 vulnerabilities |
| `npm run build` | succeeded |
| Migration drift check (migrations vs `schema.prisma`) | no difference |

GitHub CI has failed within seconds on every run since Phase 0 and the cause has not been found (it needs someone with access to the Actions tab), so **no CI result exists** for any of this.

## 2. Coverage against the testing strategy (docs/planning/TESTING_STRATEGY.md)
| Area | Where | State |
|---|---|---|
| 3.1 Ticket creation | `tests/integration/createTicket`, `idempotency`, `rateLimit`, attachments | covered (incl. 50 parallel creates, atomic rollback, strict bodies) |
| 3.2 Identity / auth | `tests/unit/identity`, `tests/integration/identity`, **e2e `security.spec.ts`** | covered, now including tampered, wrong-secret, expired and garbage cookies, session-version bump and disabled account |
| 3.3 Access matrix | `permissions.test.ts` (every permission, every role), `access.test.ts` (SQL vs policy parity), `idor.test.ts`, e2e access tests | covered |
| 3.4 Lifecycle | `lifecycle`, `slaAndAutoClose` | covered |
| 3.5 Directory | `directory` tests with a fake provider and Graph mocks | covered; **no live Graph** |
| 3.6 Attachments | `attachments`, `storageProviders` | covered for database and local providers; S3/Azure are `UnavailableStorage` stubs (Phase 16) |
| 3.7 Jobs and notifications | `jobs`, `notifications` | covered |
| 4 Security | `tests/unit/security/*`, `tests/integration/idor.test.ts`, e2e | route inventory, strict schemas, CSP, CSRF, XSS in a real browser, secrets scan, logging policy. **ZAP baseline not run** |
| 6 Migrations | CI drift check, `migrationLint`, startup guard tests | covered; the "upgrade from the previous release's dump" test cannot exist before a first release |
| 7 Load | `tests/load/local-harness.mjs`, results in `docs/modules/hardening.md` | targets met locally; **k6 scripts never executed**; spike run for 2 of 10 minutes |
| 8 UAT | `docs/testing/uat-scripts.md` | scripts written; **not executed** |
| 5 Entra checklist | `docs/testing/entra-checklist.md` | written; **not executed** |

## 3. Known limitations and risks
1. **No real identity provider test.** Sessions in tests are minted with the same machinery Auth.js uses after sign-in. The real Entra round trip (including the CSP's `form-action` allowance for Microsoft) is untested.
2. **No real mail test.** Graph sending is tested with mocks; `EMAIL_PROVIDER=noop` is the default; SMTP is not implemented.
3. **Single machine.** Load figures come from a 4-core container running the app, database and load generator together.
4. **Attachments** are stored in the database by default; S3/Azure are not implemented. There is no malware scanner (`[EXTERNAL]`): files are recorded as not scanned.
5. **The job runner** is at-least-once for email: a crash after sending can send a message twice.
6. **Directory search** is limited to 30 requests a minute per person (as planned); the load scenario assumes more, so fast typing may be throttled. See `hardening.md`.
7. **Reports** use UTC days and wall-clock minutes (company time zone and business-minute reporting are not applied).
8. **E2E tests** use label and role selectors tied to current UI wording; a wording change will need a test update.

## 4. `[OPEN]` and `[EXTERNAL]` items implemented as documented defaults (confirm each with IT)
| Item | Default in the code |
|---|---|
| Agents may view all tickets | off (queue-scoped); `AGENTS_VIEW_ALL_TICKETS` |
| Who may manage group membership | admin only |
| Hold reasons that pause the SLA clock | only "waiting for the requester" |
| Reopen window | 7 days |
| Auto-close of resolved tickets | after 5 working days (Mon-Fri, UTC) |
| Deleted-attachment retention | 30 days |
| Priority scale | P1-P4 (P5 collapsed into P4) |
| Ticket reference format | `INC0000042` / `REQ0000042` |
| Employee eligibility filter | enabled Member accounts with a mail or UPN, minus configured service-account prefixes |
| Notification emails per person | on unless the person turns them off |
| Escalation on resolve breach | also notify managers; no automatic reassignment |
| Malware scan before download | not required (no scanner configured) |
| Outbound mail | `noop` until Graph is configured |
| SLA targets, business calendars, holidays, categories, groups | none created by the code; entered by IT in the admin screens |
| Reporting time zone | UTC |

## 5. Before go-live (in order)
1. Find and fix the GitHub CI failure; get a green run on `main`.
2. Owner approves Phase 12 in writing; create the Neon project and roles; apply migrations and `prisma/ops/app_role_grants.sql`; run `verify_app_role.sql`.
3. Company IT: Entra registration, roles, test accounts, Graph consent and mailbox scope.
4. Phase 13 (owner approval): new Vercel project, environment variables, staging deployment; confirm `netlink-support` is unchanged.
5. Run the Entra checklist, UAT and the k6 scripts on staging; fix defects; repeat what changed.
6. Load reference data; run the directory sync; compare the employee count.
7. Set the backup schedule and perform a test restore.
8. Complete `go-live-checklist.md`; the owner signs below.

## 6a. Release 2 (Phase 15), added after the runs above
Built on documented defaults at the owner's request, **each switched off** until IT confirms its `[OPEN]` defaults (`docs/modules/`):
canned responses (`canned-responses.md`, always on, agents only), knowledge base (`knowledge-base.md`, always on), Teams notifications (`teams-notifications.md`, `TEAMS_NOTIFICATIONS_ENABLED`),
approvals (`approvals.md`, `APPROVALS_ENABLED`), change management (`change-management.md`, `CHANGES_ENABLED`), email intake (`email-intake.md`, `EMAIL_INTAKE_ENABLED`).
Latest local totals on the merged tree: unit and component **678**, integration **503**, browser **19**, all passing; `npm audit` 0 vulnerabilities; migrations 0001-0009 with no drift.
**Not verified:** posting to a real Teams channel, reading a real mailbox (needs Graph `Mail.ReadWrite` restricted to the support mailbox), real approval and CAB workflows with company staff. Email intake and approvals change how requests flow; run UAT scripts for them before switching them on.
Not built: catalog forms (15.2), ticket links/merge and CSAT (15.6), AI classification (15.8).

## 6b. Company-server preparation (Phase 16)
Built and verified locally (`docs/ops/company-server.md`, `database-migration.md`, `disaster-recovery.md`, `break-glass-admin.md`, `docs/modules/storage-providers.md`):
one image for web and worker with a separate migrator target and a production compose example; S3 and Azure Blob providers (contract tests against **Adobe S3Mock** and **Azurite**, not against real AWS or Azure, and not MinIO, whose image registry was not reachable); per-file storage routing; `scripts/migrate-storage.ts` (copy, verify, switch; never deletes; doubly-confirmed purge); read-only `MAINTENANCE_MODE`; a worker heartbeat; break-glass admin SQL (audited, tested); a database fingerprint (`prisma/ops/verify_counts.sql`).
Rehearsed locally: dump, restore under restricted roles, grants, and an identical fingerprint; the container read-only, non-root, with health checks, job processing, maintenance mode and the migrator on an empty database.
Latest local totals: unit and component **714**, integration **555** (with emulators; 2 emulator tests are skipped without them), browser **19**, `npm audit` 0 vulnerabilities, migrations 0001-0009.
**Not done:** any deployment to a company server; the company PostgreSQL, secret manager, proxy/TLS, log and alerting stack; PITR and restore drills; real S3/Azure storage; real data volumes and migration timings (so the maintenance window is unknown); the image is large (1.9 GB, full Node base).

## 6. Sign-off
| Role | Name | Decision | Date | Signature |
|---|---|---|---|---|
| Developer (test evidence reviewed) | | | | |
| IT manager | | | | |
| Security reviewer | | | | |
| Owner | | | | |
