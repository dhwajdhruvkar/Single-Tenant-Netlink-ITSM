# Attachment storage providers (Phase 16)

| `STORAGE_PROVIDER` | Where new files go | Use |
|---|---|---|
| `database` (default) | the `StoredObject` table | Neon / small installs. Limited by database size, which is why object storage is required at volume |
| `local` | a directory | **development only**; refused in production |
| `s3` | an S3 or S3-compatible bucket | AWS S3, MinIO, Ceph, ... |
| `azure_blob` | an Azure Blob container | Azure |

## Settings
- **S3:** `S3_BUCKET` (must exist), `S3_REGION` (or `S3_ENDPOINT` for an S3-compatible service), optional `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`, `S3_ACCESS_KEY_ID` + `S3_SECRET_ACCESS_KEY` (both or neither: neither uses the host's own credentials, e.g. an instance role), `S3_SSE` (`AES256` or `aws:kms`).
- **Azure:** `AZURE_STORAGE_CONTAINER` (must exist) and either `AZURE_STORAGE_CONNECTION_STRING` or `AZURE_STORAGE_ACCOUNT` + `AZURE_STORAGE_KEY`.
The app **never creates or lists buckets or containers** and only touches keys of the form `itsm/<env>/att/<yyyy>/<mm>/<uuid>` (validated on every call, so a key can never reach another namespace). Startup refuses an incomplete configuration and names the missing settings (never a secret value). Give the storage identity the minimum: read, write and delete objects under that prefix. Turn on versioning/soft delete there.

## Behaviour
- Every file records its own provider. **Downloads and cleanup follow the file's provider**, not just the current setting, so you can change `STORAGE_PROVIDER` for new files and old files keep working until they are migrated.
- Moving existing files: `scripts/migrate-storage.ts` (copy, verify against the stored SHA-256, then switch the row; resumable; never deletes; a separate, doubly-confirmed `--purge-source` step removes the old copies). See `docs/ops/database-migration.md` step 8.

## How it was tested
The same contract suite (11 tests: exact byte and content-type round trip, missing keys, delete semantics, overwrite, 1 MB, key independence, traversal keys refused) runs against the database and local providers, and against **Azurite** (Azure) and **Adobe S3Mock** (an S3-compatible emulator) via `docker-compose.emulators.yml` when the `TEST_*` variables are set. The migration tests (9 per target) run against the local provider and both emulators. **Not tested:** real AWS S3, real Azure Storage, MinIO itself (its image registry was not reachable when this was built), server-side encryption on a real service, and large files (the upload limit and memory use were exercised at 1-4 MB). The emulators accept any credentials, so authentication and permission errors are covered only by unit tests with injected clients.
