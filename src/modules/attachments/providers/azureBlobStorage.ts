import { BlobServiceClient, StorageSharedKeyCredential, type ContainerClient } from "@azure/storage-blob";
import { assertValidKey } from "../keys";
import type { ObjectStorage, StoredObjectBody } from "../ports";
import { StorageUnavailableError } from "../ports";

// Azure Blob Storage. The container must already exist; the app never creates containers and only touches keys that pass assertValidKey.
// Authenticate with a connection string, or an account name plus key (or inject a container client for tests).

export interface AzureBlobOptions {
  container: string;
  connectionString?: string;
  account?: string;
  accountKey?: string;
  /** e.g. https://<account>.blob.core.windows.net, or the emulator URL when using an account + key */
  accountUrl?: string;
  containerClient?: Pick<ContainerClient, "getBlockBlobClient">;
}

const missing = (e: unknown) => {
  const x = e as { statusCode?: number; code?: string };
  return x?.statusCode === 404 || x?.code === "BlobNotFound";
};

export class AzureBlobObjectStorage implements ObjectStorage {
  readonly provider = "azure_blob" as const;
  private readonly container: Pick<ContainerClient, "getBlockBlobClient">;

  constructor(opts: AzureBlobOptions) {
    if (!opts.container) throw new StorageUnavailableError("AZURE_STORAGE_CONTAINER is required for STORAGE_PROVIDER=azure_blob.");
    if (opts.containerClient) { this.container = opts.containerClient; return; }
    let service: BlobServiceClient;
    if (opts.connectionString) service = BlobServiceClient.fromConnectionString(opts.connectionString);
    else if (opts.account && opts.accountKey) service = new BlobServiceClient(opts.accountUrl ?? `https://${opts.account}.blob.core.windows.net`, new StorageSharedKeyCredential(opts.account, opts.accountKey));
    else throw new StorageUnavailableError("Set AZURE_STORAGE_CONNECTION_STRING, or AZURE_STORAGE_ACCOUNT and AZURE_STORAGE_KEY.");
    this.container = service.getContainerClient(opts.container);
  }

  async put(key: string, body: Buffer, opts: { contentType: string }): Promise<void> {
    assertValidKey(key);
    await this.container.getBlockBlobClient(key).uploadData(body, { blobHTTPHeaders: { blobContentType: opts.contentType } });
  }

  async get(key: string): Promise<StoredObjectBody | null> {
    assertValidKey(key);
    const blob = this.container.getBlockBlobClient(key);
    try {
      const [body, props] = await Promise.all([blob.downloadToBuffer(), blob.getProperties()]);
      return { body, contentType: props.contentType ?? "application/octet-stream" };
    } catch (e) {
      if (missing(e)) return null;
      throw e;
    }
  }

  async exists(key: string): Promise<boolean> {
    assertValidKey(key);
    return this.container.getBlockBlobClient(key).exists();
  }

  async delete(key: string): Promise<boolean> {
    assertValidKey(key);
    return (await this.container.getBlockBlobClient(key).deleteIfExists()).succeeded;
  }
}
