# Incident runbook

Audience: whoever is on call for the Netlink ITSM. The system is a Next.js web app, a job worker (or a cron endpoint on Vercel) and PostgreSQL. SQL below was run against the real schema
(inside a rolled-back transaction); run it as the **migrator/admin** role, never against production without a second person watching.
**Never** run `prisma migrate reset`, `prisma db push`, `DROP` or `TRUNCATE` on any Neon database, and never touch the original `netlink-support` project.

## 1. Severity and first five minutes
| Sev | Meaning | Target |
|---|---|---|
| S1 | Nobody can sign in or log tickets, or data may have been exposed | respond now, update every 30 min |
| S2 | A feature is down (mail, dashboards, attachments) or jobs are stuck | respond within 1 h |
| S3 | Cosmetic or single-user problem | next working day |

1. Note the time, who reported it, and a request id if the user saw one (`x-request-id` response header / error log).
2. Check `GET /api/health` (process alive) and `GET /api/ready` (database reachable, migrations known). Ready failing = database or configuration, not the app code.
3. Look at the platform's logs for `"level":"error"`. Logs are JSON lines; credentials are redacted and personal data is not logged.
4. Decide: fix forward, roll back the deploy, or switch a feature off (section 3). Tell the service desk lead.

## 2. Scenarios
| Symptom | Likely cause | What to do |
|---|---|---|
| Everyone is bounced to sign-in or gets "access denied" | Entra app registration, secret expired, `tid` mismatch, wrong `AUTH_URL`/redirect URI | Check the Entra sign-in logs; check `ENTRA_*` and `AUTH_*` settings; rotate the client secret if expired (section 4) |
| One person is refused | Account disabled, not eligible in the directory, role removed | Look at `UserAccount.status`, `Employee.isEligible/accountEnabled/directoryDeletedAt`; run a directory sync |
| `/api/ready` fails right after a deploy | Migrations not applied, or the startup guard refused the database | The app refuses a database that has a `Tenant` table or foreign migrations on purpose. Apply `prisma migrate deploy` with the migrator role; never "fix" it by editing the guard |
| Pages work but writes fail with 429 | A rate limit (per person, shared across instances) | Wait for `Retry-After`; if legitimate (an outage spike) raise the specific limit in code, do not remove it |
| Emails are not arriving | `EMAIL_PROVIDER=noop`, Graph consent or mailbox scope, throttling | See section 3. Dead `notify.email` jobs are re-queued below once the cause is fixed |
| Notifications or SLA warnings are late | Worker/cron not running, backlog | Job queries below |
| A ticket shows a wrong SLA status | Status is derived on read; background jobs only send signals | Check `slaPausedAt`, due dates and the calendar/holidays of the policy; do not edit timestamps by hand without an audit note |
| Dashboard looks wrong | Days are UTC and durations wall-clock by default | See `docs/modules/reporting.md` |

### Job queue
Stored times are UTC: run `SET timezone = 'UTC';` first in the same session, or comparisons with `now()` will be off.
```sql
SET timezone = 'UTC';
-- what is waiting, running, dead
SELECT kind, status, count(*) FROM "Job" GROUP BY 1,2 ORDER BY 1,2;
-- the newest failures and why
SELECT id, kind, attempts, left("lastError", 120) FROM "Job" WHERE status = 'dead' ORDER BY "completedAt" DESC LIMIT 20;
-- stuck for 15+ minutes (worker down?)
SELECT count(*) FROM "Job" WHERE status IN ('queued','running') AND "runAfter" < now() - interval '15 minutes';
-- are the schedules ticking?
SELECT name, "lastSlotAt", "lastSuccessAt", left("lastError", 80) FROM "JobSchedule" ORDER BY name;
```
After the cause is fixed, retry dead mail jobs (at-least-once delivery: a retry can duplicate an email that was in fact sent):
```sql
SET timezone = 'UTC';
UPDATE "Job" SET status = 'queued', attempts = 0, "runAfter" = now(), "lockedBy" = NULL, "lockedUntil" = NULL, "lastError" = NULL, "completedAt" = NULL
WHERE status = 'dead' AND kind = 'notify.email';
```
Jobs left `running` by a crashed worker are picked up again by themselves when the lease (`lockedUntil`) expires. The worker drains a backlog without pausing; a 5,000-notification backlog took about 40 seconds locally.

## 3. Switches
| Switch | Effect |
|---|---|
| `EMAIL_PROVIDER=noop` | Stops all outgoing mail; in-app notifications continue; queued mail jobs succeed without sending (decide whether to re-queue later) |
| Stop the worker / remove the cron | Stops background work; the app keeps serving. SLA status shown to users is derived on read, so it stays correct |
| `EMAIL_INTAKE_ENABLED=false` | Stops turning mail into tickets at once (the `mail.intake` schedule stops; mail stays unread in the mailbox and is picked up when re-enabled). Held mail stays visible at `/desk/inbox` |
| `TEAMS_NOTIFICATIONS_ENABLED=false` | Stops Teams channel posts; queued `notify.teams` jobs do nothing |
| `APPROVALS_ENABLED=false` | New tickets stop waiting for approval. Tickets already waiting stay on hold until their approver decides or someone cancels them |
| `CHANGES_ENABLED=false` | Hides change management (pages and API answer 404); data is kept |
| `AGENTS_VIEW_ALL_TICKETS` | Controls the agent visibility option ([OPEN], default off) |
| Maintenance | Deploy a build that serves a static page, or scale the web app to zero. The database is untouched |

## 4. Security incidents
- **Suspected account compromise.** Revoke their sessions at once, then disable the account if needed. Both take effect on the person's next request (the app re-reads the database every time):
  ```sql
  SET timezone = 'UTC';
  UPDATE "UserAccount" SET "sessionVersion" = "sessionVersion" + 1 WHERE "employeeId" = '<employee id>';
  UPDATE "UserAccount" SET status = 'disabled', "disabledAt" = now(), "disabledReason" = '<incident ref>' WHERE "employeeId" = '<employee id>';
  ```
  Then disable them in Entra and review what they did: `SELECT action, "occurredAt", "entityType", "entityId" FROM "AuditLog" WHERE "actorEmployeeId" = '<employee id>' ORDER BY "occurredAt" DESC LIMIT 200;`
- **Revoke everybody.** Change `AUTH_SECRET` (all session cookies become invalid) and redeploy.
- **Secret leaked** (client secret, cron secret, database password, storage key): rotate it at the source first, update the environment variable, redeploy, then confirm the old value no longer works.
  Rotate: `AUTH_SECRET`, `CRON_SECRET`, `ENTRA_CLIENT_SECRET`, Graph credentials, `DATABASE_URL` password. History scrub (if it was committed) is a separate task; assume the value is public.
- **Possible data exposure.** Preserve logs and the audit table, note what was accessible and to whom, and inform the owner immediately. Do not delete anything. `AuditLog` is append-only for the application role.
- **Hostile content** (script in a ticket, odd attachment): the CSP and output escaping neutralise it; capture the ticket reference, archive the ticket (manager action), and keep the attachment record for review.

## 5. Deploy problems and rollback
1. A bad deploy: roll back the web app to the previous deployment (Vercel: promote the previous deployment; server: previous image tag).
2. If a **migration** shipped with it, do not run anything destructive. Migrations are additive by policy (`npm run lint:migrations` blocks unreviewed drops). The previous build ignores new columns and indexes, so rolling back the app is normally safe; roll forward with a fix migration instead of reverting the schema.
3. Confirm: `/api/ready`, sign in as a test user, open a ticket, check the job queue is draining.

## 6. Backups and restore
Neon: point-in-time restore and snapshots (set a schedule before go-live; see the checklist). Company server: nightly `pg_dump` plus WAL archiving per the migration runbook.
A restore replaces data, so it is a destructive step: it needs a second person and a written confirmation naming the **project, branch and database** before anything runs. After a restore: apply any migrations newer than the backup, run a directory sync, check the job queue, tell users what time range was lost.

## 7. After the incident
Write down: timeline, impact, root cause, what worked, what to change. Add a regression test for any code defect (project rule: every bug fix gets one).
