-- Least-privilege grants for the runtime role. NOT a Prisma migration: it names roles that exist only where an operator created them
-- (Phase 12 on Neon, Phase 15/16 on the company server), so it must never run in local development or in CI's migration path.
--
-- Run as itsm_migrator (the schema owner) against the application database, after `prisma migrate deploy`:
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/ops/app_role_grants.sql
-- Re-run it after every migration that adds tables (it is idempotent). Roles are created by the operator first:
--   CREATE ROLE itsm_migrator LOGIN PASSWORD '...';   -- owns the database and schema
--   CREATE ROLE itsm_app      LOGIN PASSWORD '...';   -- used by the running application (DATABASE_URL)
--
-- What itsm_app can do: read/write application data. What it cannot: change the schema, touch migration history, or alter or erase the
-- audit trail (AuditLog is INSERT and SELECT only, so a compromised application cannot rewrite history).

BEGIN;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO itsm_app;

-- Application data: normal DML.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO itsm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO itsm_app;

-- The startup guard reads the migration history; nothing may change it.
REVOKE ALL ON TABLE "_prisma_migrations" FROM itsm_app;
GRANT SELECT ON TABLE "_prisma_migrations" TO itsm_app;

-- Append-only audit trail.
REVOKE ALL ON TABLE "AuditLog" FROM itsm_app;
GRANT SELECT, INSERT ON TABLE "AuditLog" TO itsm_app;

-- Tables and sequences created by later migrations are usable straight away (AuditLog stays restricted because it already exists).
ALTER DEFAULT PRIVILEGES FOR ROLE itsm_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO itsm_app;
ALTER DEFAULT PRIVILEGES FOR ROLE itsm_migrator IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO itsm_app;

COMMIT;
