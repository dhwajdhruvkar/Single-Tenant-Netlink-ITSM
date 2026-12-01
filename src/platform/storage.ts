import { DatabaseStorage } from "@/modules/attachments/providers/databaseStorage";
import { LocalDiskStorage } from "@/modules/attachments/providers/localDiskStorage";
import { AzureBlobObjectStorage } from "@/modules/attachments/providers/azureBlobStorage";
import { S3ObjectStorage } from "@/modules/attachments/providers/s3Storage";
import { keyEnvFor } from "@/modules/attachments/keys";
import { noopScanner, StorageUnavailableError } from "@/modules/attachments/ports";
import type { ObjectStorage } from "@/modules/attachments/ports";
import { effectiveMaxBytes } from "@/modules/attachments/validation";
import type { AttachmentDeps } from "@/modules/attachments/service";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { AppError } from "@/platform/errors";

// Composition root for attachment storage. Provider choice is configuration only; modules never see which one is in use.

/** A client for one provider, built from configuration. A provider that is not configured here (e.g. s3 while migrating from database) is a clear error, not a guess. */
export function storageFor(provider: "database" | "s3" | "azure_blob" | "local"): ObjectStorage {
  const cfg = loadConfig();
  switch (provider) {
    case "database": return new DatabaseStorage(prisma);
    case "local": return new LocalDiskStorage(cfg.STORAGE_LOCAL_DIR);
    case "s3":
      if (!cfg.S3_BUCKET) throw new StorageUnavailableError("Objects are stored in S3 but S3_BUCKET is not configured.");
      return new S3ObjectStorage({ bucket: cfg.S3_BUCKET, region: cfg.S3_REGION ?? "us-east-1", endpoint: cfg.S3_ENDPOINT, forcePathStyle: cfg.S3_FORCE_PATH_STYLE || undefined, accessKeyId: cfg.S3_ACCESS_KEY_ID, secretAccessKey: cfg.S3_SECRET_ACCESS_KEY, serverSideEncryption: cfg.S3_SSE });
    case "azure_blob":
      if (!cfg.AZURE_STORAGE_CONTAINER) throw new StorageUnavailableError("Objects are stored in Azure Blob Storage but AZURE_STORAGE_CONTAINER is not configured.");
      return new AzureBlobObjectStorage({ container: cfg.AZURE_STORAGE_CONTAINER, connectionString: cfg.AZURE_STORAGE_CONNECTION_STRING, account: cfg.AZURE_STORAGE_ACCOUNT, accountKey: cfg.AZURE_STORAGE_KEY });
  }
}

/** Where NEW files go: the configured provider. */
export function getStorage(): ObjectStorage {
  return storageFor(loadConfig().STORAGE_PROVIDER);
}

/** Dependencies for the attachment service, or a 503 when the feature is switched off (rollback flag ATTACHMENTS_ENABLED=false). */
export function getAttachmentDeps(): AttachmentDeps {
  const cfg = loadConfig();
  if (!cfg.ATTACHMENTS_ENABLED) throw new AppError(503, "attachments_disabled", "Attachments are currently disabled.");
  return {
    db: prisma,
    storage: getStorage(),
    storageFor, // reads and deletes follow each file's own provider, so a migration can run with both in use
    keyEnv: keyEnvFor(cfg.APP_ENV),
    maxBytes: effectiveMaxBytes(cfg),
    scanner: noopScanner,
    requireCleanScan: cfg.ATTACHMENT_REQUIRE_CLEAN_SCAN,
    policy: { agentsViewAllTickets: cfg.AGENTS_VIEW_ALL_TICKETS },
  };
}

/** UI settings for the attachment controls, or undefined when attachments are switched off (the controls are then not rendered). */
export function attachmentsUiConfig(): { maxBytes: number } | undefined {
  const cfg = loadConfig();
  return cfg.ATTACHMENTS_ENABLED ? { maxBytes: effectiveMaxBytes(cfg) } : undefined;
}
