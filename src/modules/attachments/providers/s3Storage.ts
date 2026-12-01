import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import { assertValidKey } from "../keys";
import type { ObjectStorage, StoredObjectBody } from "../ports";
import { StorageUnavailableError } from "../ports";

// S3 and S3-compatible object storage (AWS S3, MinIO, Ceph, ...). The bucket must already exist (created by whoever owns the storage, with versioning
// or soft delete if wanted); the app never creates or lists buckets, and only ever touches keys that pass assertValidKey (itsm/<env>/att/...).

export interface S3StorageOptions {
  bucket: string;
  region: string;
  /** set for S3-compatible services; leave out for AWS */
  endpoint?: string;
  /** most S3-compatible services need path-style URLs */
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** server-side encryption at rest: "AES256" or "aws:kms" */
  serverSideEncryption?: "AES256" | "aws:kms";
  /** injectable for tests */
  client?: Pick<S3Client, "send">;
}

const notFound = (e: unknown) => {
  const x = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return x?.name === "NoSuchKey" || x?.name === "NotFound" || x?.$metadata?.httpStatusCode === 404;
};

export class S3ObjectStorage implements ObjectStorage {
  readonly provider = "s3" as const;
  private readonly client: Pick<S3Client, "send">;

  constructor(private readonly opts: S3StorageOptions) {
    if (!opts.bucket) throw new StorageUnavailableError("S3_BUCKET is required for STORAGE_PROVIDER=s3.");
    const cfg: S3ClientConfig = {
      region: opts.region || "us-east-1",
      ...(opts.endpoint ? { endpoint: opts.endpoint } : {}),
      forcePathStyle: opts.forcePathStyle ?? Boolean(opts.endpoint),
      ...(opts.accessKeyId && opts.secretAccessKey ? { credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey } } : {}),
      maxAttempts: 3,
      requestHandler: { requestTimeout: 30_000, connectionTimeout: 5_000 },
    };
    this.client = opts.client ?? new S3Client(cfg);
  }

  async put(key: string, body: Buffer, opts: { contentType: string }): Promise<void> {
    assertValidKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.opts.bucket, Key: key, Body: body, ContentType: opts.contentType, ContentLength: body.length, ...(this.opts.serverSideEncryption ? { ServerSideEncryption: this.opts.serverSideEncryption } : {}) }));
  }

  async get(key: string): Promise<StoredObjectBody | null> {
    assertValidKey(key);
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.opts.bucket, Key: key }));
      const bytes = await r.Body?.transformToByteArray();
      if (!bytes) return null;
      return { body: Buffer.from(bytes), contentType: r.ContentType ?? "application/octet-stream" };
    } catch (e) {
      if (notFound(e)) return null;
      throw e;
    }
  }

  async exists(key: string): Promise<boolean> {
    assertValidKey(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.opts.bucket, Key: key }));
      return true;
    } catch (e) {
      if (notFound(e)) return false;
      throw e;
    }
  }

  async delete(key: string): Promise<boolean> {
    const existed = await this.exists(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: key })); // deleting a missing key is not an error in S3
    return existed;
  }
}
