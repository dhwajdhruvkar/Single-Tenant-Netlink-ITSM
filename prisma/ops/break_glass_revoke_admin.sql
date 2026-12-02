-- Undo break_glass_grant_admin.sql: remove the MANUAL admin role from one person, recompute their effective role from what remains (their Entra roles and
-- any other manual roles), sign their current sessions out, and record it. Same arguments and same rules (Entra object id, never e-mail).
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -v oid='<oid>' -v reason='<why>' -v ticket='<reference>' -f prisma/ops/break_glass_revoke_admin.sql
\if :{?oid}
\else
  DO $$ BEGIN RAISE EXCEPTION 'pass -v oid=<Entra object id>'; END $$;
\endif
\if :{?reason}
\else
  DO $$ BEGIN RAISE EXCEPTION 'pass -v reason=<why>'; END $$;
\endif
\if :{?ticket}
\else
  DO $$ BEGIN RAISE EXCEPTION 'pass -v ticket=<incident or change reference>'; END $$;
\endif

BEGIN;
SET LOCAL timezone = 'UTC'; -- the timestamp columns hold UTC, whatever the database's default time zone is

SELECT count(*) > 0 AS found, coalesce(max(ua.id::text), '') AS account_id, coalesce(max(ua.role::text), '') AS old_role
FROM "UserAccount" ua JOIN "Employee" e ON e.id = ua."employeeId"
WHERE e."entraObjectId" = :'oid'::uuid \gset

\if :found
\else
  DO $$ BEGIN RAISE EXCEPTION 'no account has that Entra object id. Nothing was changed.'; END $$;
\endif

DELETE FROM "UserAccountRole" WHERE "userAccountId" = :'account_id'::uuid AND "role" = 'admin' AND "source" = 'manual';

-- effective role = the highest role that remains; `employee` when nothing else is left
UPDATE "UserAccount" SET
  "role" = COALESCE((SELECT r FROM unnest(ARRAY['admin','manager','agent','submitter','employee']::"AppRole"[]) AS r
                     WHERE r IN (SELECT "role" FROM "UserAccountRole" WHERE "userAccountId" = :'account_id'::uuid) LIMIT 1), 'employee'),
  "sessionVersion" = "sessionVersion" + 1, "updatedAt" = now()
WHERE id = :'account_id'::uuid;

INSERT INTO "AuditLog" ("actorType", "action", "entityType", "entityId", "changes")
VALUES ('system', 'role.revoke_break_glass', 'user_account', :'account_id',
        jsonb_build_object('role', jsonb_build_array(:'old_role', (SELECT "role"::text FROM "UserAccount" WHERE id = :'account_id'::uuid)), 'reason', :'reason', 'ticket', :'ticket', 'operator', current_user));

COMMIT;
\echo 'Removed the manual admin role, recomputed the effective role, signed the person out, and recorded role.revoke_break_glass.'
