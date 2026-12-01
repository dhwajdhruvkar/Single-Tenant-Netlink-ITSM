-- Fingerprint of a database for migration and restore checks. Run the SAME file against the source and the target and diff the two outputs:
--   psql "$SOURCE_URL" -At -f prisma/ops/verify_counts.sql > source.txt
--   psql "$TARGET_URL" -At -f prisma/ops/verify_counts.sql > target.txt && diff source.txt target.txt && echo IDENTICAL
-- Read-only. Output: row counts per table, the applied migrations (name + checksum), and the stored attachment bytes per provider.
SELECT 'rows|' || table_name || '|' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name;
SELECT 'migration|' || migration_name || '|' || checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name;
SELECT 'attachments|' || "storageProvider" || '|' || count(*) || '|' || coalesce(sum("sizeBytes"), 0) FROM "Attachment" GROUP BY "storageProvider" ORDER BY "storageProvider";
SELECT 'stored_object_bytes|' || coalesce(sum(octet_length(data)), 0) FROM "StoredObject";
