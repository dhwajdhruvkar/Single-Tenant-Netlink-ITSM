-- BREAK-GLASS: grant the `admin` role to one person by hand, with an audit record. Use ONLY when nobody can administer the application any other way
-- (for example the Entra admin role assignment is broken and no admin can sign in). See docs/ops/break-glass-admin.md for who may do this and the follow-up.
--
-- Run as the schema owner (itsm_migrator) or another role that can write UserAccountRole and AuditLog, against the application database:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 \
--        -v oid='<Entra object id (oid) of the person>' -v reason='<why, one sentence>' -v ticket='<incident or change reference>' \
--        -f prisma/ops/break_glass_grant_admin.sql
--
-- The person is identified by Entra object id, NEVER by e-mail. They must already have signed in once (that is what creates their account). The grant is a
-- MANUAL role: it survives their next sign-in (Entra-sourced roles are replaced at every sign-in, manual ones are kept) and takes effect on their next request.
-- Undo it with break_glass_revoke_admin.sql. Everything is one transaction: either the role AND the audit row exist, or nothing changed.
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

-- exactly one ACTIVE account for that oid (a disabled account is not re-enabled by this script)
SELECT count(*) > 0 AS found, coalesce(max(ua.id::text), '') AS account_id, coalesce(max(ua."employeeId"::text), '') AS employee_id, coalesce(max(ua.role::text), '') AS old_role
FROM "UserAccount" ua JOIN "Employee" e ON e.id = ua."employeeId"
WHERE e."entraObjectId" = :'oid'::uuid AND ua.status = 'active' \gset

\if :found
\else
  DO $$ BEGIN RAISE EXCEPTION 'no active account has that Entra object id (the person must have signed in at least once, and not be disabled). Nothing was changed.'; END $$;
\endif

INSERT INTO "UserAccountRole" ("userAccountId", "role", "source", "grantedById", "grantedAt")
VALUES (:'account_id'::uuid, 'admin', 'manual', NULL, now())
ON CONFLICT DO NOTHING;

UPDATE "UserAccount" SET "role" = 'admin', "updatedAt" = now() WHERE id = :'account_id'::uuid;

INSERT INTO "AuditLog" ("actorType", "action", "entityType", "entityId", "changes")
VALUES ('system', 'role.grant_break_glass', 'user_account', :'account_id',
        jsonb_build_object('role', jsonb_build_array(:'old_role', 'admin'), 'reason', :'reason', 'ticket', :'ticket', 'operator', current_user, 'employeeId', :'employee_id'));

COMMIT;
\echo 'Granted admin (manual) to the account above and recorded role.grant_break_glass in the audit log. Follow docs/ops/break-glass-admin.md.'
