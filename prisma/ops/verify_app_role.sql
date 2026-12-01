-- Run as itsm_app after the grants are applied. Every statement in the "must fail" block has to raise `permission denied`.
-- psql "$APP_URL" -v ON_ERROR_STOP=0 -f prisma/ops/verify_app_role.sql
\echo '--- must succeed'
SELECT count(*) FROM "AuditLog";
INSERT INTO "AuditLog" ("actorType","action","entityType") VALUES ('system','grants.verify','grants');
SELECT count(*) FROM "Employee";
SELECT migration_name FROM "_prisma_migrations" LIMIT 1;
\echo '--- must fail (permission denied)'
UPDATE "AuditLog" SET "action" = 'tampered';
DELETE FROM "AuditLog";
TRUNCATE "AuditLog";
INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, applied_steps_count) VALUES ('x','x','x',now(),0);
DELETE FROM "_prisma_migrations";
CREATE TABLE should_not_exist (id int);
DROP TABLE "Ticket";
ALTER TABLE "Ticket" ADD COLUMN nope int;
