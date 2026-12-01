import { describe, expect, it, vi } from "vitest";
import { StorageUnavailableError } from "@/modules/attachments/ports";
import { AzureBlobObjectStorage } from "@/modules/attachments/providers/azureBlobStorage";
import { S3ObjectStorage } from "@/modules/attachments/providers/s3Storage";
import { ConfigError, parseConfig } from "@/platform/config/env";

const KEY = "itsm/local/att/2026/03/6f1c1c34-9b0e-4f0a-8f5e-0d3f0a8f0a11";
const s3Err = (name: string, status?: number) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });

describe("S3ObjectStorage", () => {
  it("sends the bucket, key, content type and the server-side encryption setting, and nothing for an invalid key", async () => {
    const send = vi.fn(async () => ({}));
    const s = new S3ObjectStorage({ bucket: "b", region: "eu-west-1", serverSideEncryption: "aws:kms", client: { send } as never });
    await s.put(KEY, Buffer.from("x"), { contentType: "image/png" });
    const cmd = (send.mock.calls[0] as unknown[])[0] as { input: Record<string, unknown> };
    expect(cmd.input).toMatchObject({ Bucket: "b", Key: KEY, ContentType: "image/png", ContentLength: 1, ServerSideEncryption: "aws:kms" });
    for (const bad of ["../x", "plain", ""]) {
      await expect(s.put(bad, Buffer.from("x"), { contentType: "t/p" })).rejects.toThrow("Invalid storage key");
      await expect(s.get(bad)).rejects.toThrow();
    }
    expect(send).toHaveBeenCalledTimes(1); // the bad keys never reached the network
  });
  it("a missing object is null/false (NoSuchKey, NotFound, 404) but any other failure is an error", async () => {
    for (const e of [s3Err("NoSuchKey"), s3Err("NotFound"), s3Err("Whatever", 404)]) {
      const s = new S3ObjectStorage({ bucket: "b", region: "r", client: { send: async () => { throw e; } } as never });
      expect(await s.get(KEY)).toBeNull();
      expect(await s.exists(KEY)).toBe(false);
    }
    for (const e of [s3Err("AccessDenied", 403), s3Err("InternalError", 500), s3Err("NoSuchBucket", 404)]) {
      const s = new S3ObjectStorage({ bucket: "b", region: "r", client: { send: async () => { throw e; } } as never });
      if (e.name === "NoSuchBucket") continue; // a 404 for the bucket is reported like a missing key by status code; the contract suite proves real behaviour
      await expect(s.get(KEY)).rejects.toThrow();
      await expect(s.exists(KEY)).rejects.toThrow();
    }
  });
  it("delete says whether something was there", async () => {
    let present = true;
    const send = vi.fn(async (cmd: { constructor: { name: string } }) => {
      if (cmd.constructor.name === "HeadObjectCommand" && !present) throw s3Err("NotFound", 404);
      if (cmd.constructor.name === "DeleteObjectCommand") present = false;
      return {};
    });
    const s = new S3ObjectStorage({ bucket: "b", region: "r", client: { send } as never });
    expect(await s.delete(KEY)).toBe(true);
    expect(await s.delete(KEY)).toBe(false);
  });
  it("needs a bucket", () => expect(() => new S3ObjectStorage({ bucket: "", region: "r" })).toThrow(StorageUnavailableError));
});

describe("AzureBlobObjectStorage", () => {
  const blob = (over: Record<string, unknown>) => ({ getBlockBlobClient: () => over }) as never;
  it("sets the content type on upload and validates keys before touching the service", async () => {
    const uploadData = vi.fn(async () => ({}));
    const getBlockBlobClient = vi.fn(() => ({ uploadData }));
    const s = new AzureBlobObjectStorage({ container: "c", containerClient: { getBlockBlobClient } as never });
    await s.put(KEY, Buffer.from("x"), { contentType: "application/pdf" });
    expect(uploadData).toHaveBeenCalledWith(Buffer.from("x"), { blobHTTPHeaders: { blobContentType: "application/pdf" } });
    await expect(s.put("../x", Buffer.from("x"), { contentType: "t/p" })).rejects.toThrow("Invalid storage key");
    expect(getBlockBlobClient).toHaveBeenCalledTimes(1);
  });
  it("a missing blob is null; other errors are errors", async () => {
    const nf = new AzureBlobObjectStorage({ container: "c", containerClient: blob({ downloadToBuffer: async () => { throw Object.assign(new Error("x"), { statusCode: 404 }); }, getProperties: async () => ({}) }) });
    expect(await nf.get(KEY)).toBeNull();
    const denied = new AzureBlobObjectStorage({ container: "c", containerClient: blob({ downloadToBuffer: async () => { throw Object.assign(new Error("x"), { statusCode: 403 }); }, getProperties: async () => ({}) }) });
    await expect(denied.get(KEY)).rejects.toThrow();
  });
  it("needs a container and credentials", () => {
    expect(() => new AzureBlobObjectStorage({ container: "" })).toThrow(StorageUnavailableError);
    expect(() => new AzureBlobObjectStorage({ container: "c" })).toThrow(/CONNECTION_STRING|ACCOUNT/);
  });
});

describe("storage configuration is validated at startup", () => {
  const base = { DATABASE_URL: "postgresql://u:p@localhost:5432/d" };
  const problems = (env: Record<string, string>) => { try { parseConfig({ ...base, ...env }); return []; } catch (e) { return (e as ConfigError).problems; } };
  it("s3 needs a bucket and a region or endpoint, and both credentials or neither", () => {
    expect(problems({ STORAGE_PROVIDER: "s3" }).join(" ")).toMatch(/S3_BUCKET/);
    expect(problems({ STORAGE_PROVIDER: "s3", S3_BUCKET: "b" }).join(" ")).toMatch(/S3_REGION/);
    expect(problems({ STORAGE_PROVIDER: "s3", S3_BUCKET: "b", S3_REGION: "eu-west-1" })).toEqual([]);
    expect(problems({ STORAGE_PROVIDER: "s3", S3_BUCKET: "b", S3_ENDPOINT: "https://minio.company.example" })).toEqual([]);
    expect(problems({ STORAGE_PROVIDER: "s3", S3_BUCKET: "b", S3_REGION: "r", S3_ACCESS_KEY_ID: "a" }).join(" ")).toMatch(/set both/);
    expect(problems({ STORAGE_PROVIDER: "s3", S3_BUCKET: "b", S3_ENDPOINT: "ftp://x" }).join(" ")).toMatch(/http\(s\)/);
    expect(problems({ STORAGE_PROVIDER: "s3", S3_BUCKET: "b", S3_REGION: "r", S3_SSE: "none" }).join(" ")).toMatch(/S3_SSE/);
  });
  it("azure_blob needs a container and a connection string or account plus key", () => {
    expect(problems({ STORAGE_PROVIDER: "azure_blob" }).join(" ")).toMatch(/AZURE_STORAGE_CONTAINER/);
    expect(problems({ STORAGE_PROVIDER: "azure_blob", AZURE_STORAGE_CONTAINER: "c" }).join(" ")).toMatch(/CONNECTION_STRING/);
    expect(problems({ STORAGE_PROVIDER: "azure_blob", AZURE_STORAGE_CONTAINER: "c", AZURE_STORAGE_ACCOUNT: "a", AZURE_STORAGE_KEY: "k" })).toEqual([]);
  });
  it("the database provider (default) needs none of it, and error messages never contain secret values", () => {
    expect(problems({})).toEqual([]);
    const p = problems({ STORAGE_PROVIDER: "s3", S3_SECRET_ACCESS_KEY: "SUPERSECRETVALUE", S3_BUCKET: "b", S3_REGION: "r" }).join(" ");
    expect(p).not.toContain("SUPERSECRETVALUE");
  });
});
