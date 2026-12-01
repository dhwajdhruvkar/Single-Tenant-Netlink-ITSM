# Runbook: moving the database from Neon to a company PostgreSQL

Used when the application moves from the temporary Neon/Vercel setup to a company server (`company-server.md`). **The core of this procedure was rehearsed locally** between two PostgreSQL 17 databases (steps 3-6 below, including the restricted roles and the grants); the Neon-specific connection details, the real data volume and the real timings were not, and no cloud resource was touched.

## Rules (from the project's hard prohibitions)
- Nothing in this runbook deletes or resets the source. **Never** run `prisma migrate reset`, `prisma db push`, `DROP` or `TRUNCATE` against any Neon database. Never touch the original `netlink-support` project.
- Archiving or deleting the Neon database at the end is a **destructive step**: it needs the owner's written approval **and a separate confirmation naming the Neon project, branch and database**. Nothing here does it.
- Two people: one runs, one watches and checks each verification output.

## Before you start
- [ ] The company PostgreSQL exists, is the **same major version** as Neon, and has the roles `itsm_migrator` (owner of the database) and `itsm_app`.
- [ ] The new object storage (S3 or Azure Blob) exists with an empty bucket/container, and the new environment's settings are ready (`company-server.md` section 3).
- [ ] A date and a maintenance window are agreed; users have been told that the system will be read-only for the duration.
- [ ] You have the Neon **direct** connection string (not the pooler) for the dump, and `psql`, `pg_dump` and `pg_restore` of the same major version.
- [ ] A fresh Neon snapshot/branch exists as a fallback.

## Steps
1. **Freeze writes.** Set `MAINTENANCE_MODE=true` on the running (Neon-backed) web service and redeploy/restart. From then on every change, sign-in and the cron endpoint answer 503; reading continues and users see a banner. **Stop the worker** (and remove the Vercel cron) so nothing writes in the background. Confirm: `POST /api/tickets/self` returns 503.
2. **Record the source fingerprint** (read-only):
   `psql "$NEON_DIRECT_URL" -At -f prisma/ops/verify_counts.sql > source.txt`
3. **Dump** (custom format, no ownership or privileges, so the target roles apply):
   `pg_dump "$NEON_DIRECT_URL" -Fc --no-owner --no-privileges -f itsm.dump`
4. **Restore** into the empty company database as the owner role:
   `pg_restore -d "$TARGET_MIGRATOR_URL" --no-owner --no-privileges --role=itsm_migrator --exit-on-error itsm.dump`
5. **Re-apply the grants** (idempotent) and check them:
   `psql "$TARGET_MIGRATOR_URL" -v ON_ERROR_STOP=1 -f prisma/ops/app_role_grants.sql`
   `psql "$TARGET_APP_URL" -f prisma/ops/verify_app_role.sql` (every statement in the "must fail" block must say `permission denied` / `must be owner`).
6. **Verify the copy is identical** (same file, target database) and compare:
   `psql "$TARGET_MIGRATOR_URL" -At -f prisma/ops/verify_counts.sql > target.txt && diff source.txt target.txt && echo IDENTICAL`
   It compares row counts for every table, the applied migrations with their checksums, and the attachment totals per provider. **Do not continue unless it prints `IDENTICAL`.** (Rehearsal: it printed IDENTICAL for a restored copy and showed a difference when one row was added.)
7. **Apply any newer migrations** the new release needs: `docker compose ... --profile migrate run --rm migrate` (migrator role), then re-run step 5.
8. **Copy the attachments** if they are stored in the database (`docs/modules/storage-providers.md`): with the target storage settings in the environment,
   `npx tsx scripts/migrate-storage.ts --from database --to s3 --dry-run` (look first), then `--limit 20 --yes` (a trial), then `--yes` (all; safe to re-run). Every file is copied, read back and checked against the hash recorded at upload before its row is switched; nothing is deleted. Exit code 0 and a report with empty `failed`, `hashMismatch` and `missingAtSource` lists are required. Downloads keep working throughout because each file is read from the provider its row names.
9. **Switch.** Point the new environment's `DATABASE_URL` (app role) at the company database, set `STORAGE_PROVIDER` to the new provider, `MAINTENANCE_MODE=false`, start `web`, then `worker`. Point DNS/the proxy at the new web. Update the Entra redirect URI if the hostname changed.
10. **Smoke test** (a person who is not the operator): sign in; open "My tickets"; create a ticket with an attachment and download it; open an old attachment (it must download from the new storage); as an agent, change a ticket's status; check `/api/ready`; confirm the worker's health check is healthy and `SELECT count(*) FROM "Job" WHERE status = 'dead'` is 0; look at `/desk/dashboard`.
11. **Keep the source.** Leave Neon in read-only use for an agreed number of days. Optionally, once the owner approves, delete the now-redundant database copies of migrated attachments: `scripts/migrate-storage.ts ... --purge-source --i-have-owner-approval --confirm-database <database>@<host>` (it re-verifies every file on the target first, and refuses without both flags).

## If something goes wrong
| When | Do this |
|---|---|
| Any verification in steps 5-8 fails | Stop. The source is untouched and still the system of record: set `MAINTENANCE_MODE=false` on the old environment and restart its worker. Fix and retry the whole procedure (restore into a **new** empty database) |
| After the switch, before users did much | Same: point back at Neon (it was frozen, so it is complete) and leave the new database for analysis. Changes made on the new side since the switch must be re-entered by hand: this is why steps 9-10 are done quickly and the window is announced |
| After a day or more on the new database | Do **not** go back to Neon. Fix forward, or restore the new database from its own backup (`disaster-recovery.md`) |

## Things to decide with IT (`[OPEN]`)
How long the Neon copy is kept; the real maintenance window (measure the dump and restore time on a copy first; this is unknown today); who holds the migrator credentials and where they are stored.
