# Disaster recovery runbook

What to do when the database, the object storage, the servers or the secrets are lost or untrustworthy. **RPO and RTO are `[OPEN]`**: the company has not set them, so the backup schedule below is a recommendation to confirm. A logical dump and restore was rehearsed locally (`database-migration.md`); point-in-time recovery on the company PostgreSQL, restores from the company's backup product and a full rebuild on new hardware were **not** rehearsed and need a drill before go-live.

## What there is to protect
| Asset | Where | Recovery source |
|---|---|---|
| Tickets, messages, audit, settings, users | PostgreSQL | backups below |
| Attachments | object storage (S3/Azure) or, until migrated, the `StoredObject` table | storage versioning/soft delete; the database backup if stored there |
| Configuration and secrets | the company secret manager / `.env.production` | the secret manager; rotation list below |
| The application | image `netlink-itsm:<version>` | rebuild from the Git tag; keep the last two images |

## Backups (recommended; confirm RPO/RTO)
- **PostgreSQL:** a daily full backup plus continuous WAL archiving for point-in-time recovery (RPO in minutes), kept per company standard; a monthly logical dump as an independent copy (`pg_dump -Fc --no-owner --no-privileges`). On Neon (temporary): branch/snapshot history and a snapshot schedule set before go-live.
- **Object storage:** versioning and soft delete enabled with a retention of at least 30 days (the app itself keeps deleted attachment bytes for 30 days before purging); a second copy in another location if the company standard requires it.
- **Restore test every quarter**, recorded: date, who, which backup, time taken, `verify_counts.sql` result.

## Restore the database
1. **Declare it** and tell the service desk. Set `MAINTENANCE_MODE=true` if the application is still running against a damaged database; stop the worker. Do not delete or "fix" anything in the damaged database: keep it for analysis.
2. **Choose the point.** Latest good backup, or a point in time just before the damage (WAL/PITR) or Neon's restore. Write down the chosen time: everything after it is lost and users must be told what to re-enter.
3. **Restore into a NEW empty database** (never over the damaged one): from a dump, `pg_restore -d "$NEW_MIGRATOR_URL" --no-owner --no-privileges --role=itsm_migrator --exit-on-error <dump>`; from PITR, use the platform's restore to a new instance.
4. **Bring the schema and grants current:** run the `migrate` job (applies any migrations newer than the backup), then `prisma/ops/app_role_grants.sql` and `prisma/ops/verify_app_role.sql`.
5. **Check it:** `psql <new> -At -f prisma/ops/verify_counts.sql`, compare with the last known fingerprint if you have one, and eyeball the newest ticket and audit timestamps against the chosen point.
6. **Repoint** `DATABASE_URL` (app role), start `web` then `worker`, set `MAINTENANCE_MODE=false`.
7. **Afterwards:** run a directory sync (people may have changed since the backup), check the job queue (`Job` rows in `queued`/`dead`), run the smoke test in `database-migration.md` step 10, and tell users the time range that was lost. Anyone whose sessions pre-date the restore keeps working only if their account version still matches; if in doubt, change `AUTH_SECRET` to sign everyone out.

## Restore attachments
- If the bucket/container lost objects: restore from versioning/soft delete or the second copy. The app tells you what is missing: a download of a missing file logs `attachment object missing from storage` with the attachment id and answers 404 for that file only.
- If the attachments are still in the database table, they come back with the database restore.
- Never edit `Attachment.storageProvider` by hand; use `scripts/migrate-storage.ts` (it verifies every copy).

## Lost or leaked secrets: rotation order
`AUTH_SECRET` (signs everyone out), `CRON_SECRET`, `ENTRA_CLIENT_SECRET`, Graph credentials, the database passwords (`itsm_app` first, then `itsm_migrator`), object-storage keys, Teams webhook URLs. Rotate at the source, update the secret manager, restart, then confirm the old value no longer works. A leaked value that was committed must also be treated as public forever.

## Nobody can administer the application
Use the break-glass procedure (`break-glass-admin.md`): a manual, audited admin grant by Entra object id.

## Rebuild on new hardware
1. New host with Docker and the reverse proxy; restore the compose file and `.env.production` from the secret manager.
2. `docker build` from the release tag (or load the saved image), restore the database as above, start `web` then `worker`.
3. Point DNS at the new proxy; update the Entra redirect URI if the hostname changed.

## Drills to schedule before go-live
Restore the latest backup into a scratch database and run `verify_counts.sql`; do a point-in-time restore; restore one deleted object from storage versioning; rotate `AUTH_SECRET` in staging and confirm everyone is signed out.
