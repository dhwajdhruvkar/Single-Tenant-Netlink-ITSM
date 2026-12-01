// Names of every migration in prisma/migrations. A unit test fails if this list and the directory disagree, so it
// cannot silently go stale. Used by the startup guard to recognise a database that belongs to a different application.
export const KNOWN_MIGRATIONS: readonly string[] = ["0001_baseline", "0002_indexes_checks", "0003_notification_dedupe", "0004_resolved_at_index", "0005_canned_responses", "0006_knowledge_base", "0007_approvals", "0008_change_management", "0009_email_intake"];
