import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { BlobServiceClient, StorageSharedKeyCredential } from "@azure/storage-blob";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { migrateStorage, purgeMigratedSource, sha256 } from "@/modules/attachments/migrate";
import type { ObjectStorage } from "@/modules/attachments/ports";
import { AzureBlobObjectStorage } from "@/modules/attachments/providers/azureBlobStorage";
import { DatabaseStorage } from "@/modules/attachments/providers/databaseStorage";
import { LocalDiskStorage } from "@/modules/attachments/providers/localDiskStorage";
import { S3ObjectStorage } from "@/modules/attachments/providers/s3Storage";
import { readAttachment, stageAttachment, type AttachmentDeps } from "@/modules/attachments/service";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { JPEG, PDF, PNG } from "../support/files";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
const dirs: string[] = [];
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))); await disconnect(); });

const S3_ENDPOINT = process.env.TEST_S3_ENDPOINT;
const AZ_URL = process.env.TEST_AZURITE_URL, AZ_ACCOUNT = process.env.TEST_AZURITE_ACCOUNT, AZ_KEY = process.env.TEST_AZURITE_KEY;
const targets: Array<[string, () => Promise<ObjectStorage>]> = [
  ["local disk", async () => { await import("node:fs/promises").then((f) => f.mkdir("storage-local", { recursive: true })); const d = await mkdtemp(join("storage-local", "mig-")); dirs.push(d); return new LocalDiskStorage(d); }],
];
if (S3_ENDPOINT) targets.push(["s3 (emulator)", async () => {
  const bucket = `mig-${Math.random().toString(36).slice(2, 10)}`;
  await new S3Client({ region: "us-east-1", endpoint: S3_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: "test", secretAccessKey: "test" } }).send(new CreateBucketCommand({ Bucket: bucket }));
  return new S3ObjectStorage({ bucket, region: "us-east-1", endpoint: S3_ENDPOINT, forcePathStyle: true, accessKeyId: "test", secretAccessKey: "test" });
}]);
if (AZ_URL && AZ_ACCOUNT && AZ_KEY) targets.push(["azure blob (emulator)", async () => {
  const container = `mig-${Math.random().toString(36).slice(2, 10)}`;
  await new BlobServiceClient(AZ_URL, new StorageSharedKeyCredential(AZ_ACCOUNT, AZ_KEY)).getContainerClient(container).create();
  return new AzureBlobObjectStorage({ container, account: AZ_ACCOUNT, accountKey: AZ_KEY, accountUrl: AZ_URL });
}]);

const source = new DatabaseStorage(prisma);
const srcDeps = (): AttachmentDeps => ({ db: prisma, storage: source, keyEnv: "local", maxBytes: 4 * 1024 * 1024 });
async function seed(n = 4) {
  const owner = await W.actor("employee");
  const files = [PNG, JPEG, PDF, Buffer.alloc(300_000, 9)].slice(0, n);
  const names = ["a.png", "b.jpg", "c.pdf", "d.png"];
  const types = ["image/png", "image/jpeg", "application/pdf", "image/png"];
  const ids: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const bytes = i === 3 ? Buffer.concat([PNG, files[i]]) : files[i];
    ids.push((await stageAttachment(srcDeps(), owner, { fileName: names[i], declaredType: types[i], bytes })).id);
  }
  return { owner, ids, rows: () => prisma.attachment.findMany({ orderBy: { id: "asc" } }) };
}
/** wraps a storage so chosen operations misbehave */
function sabotage(inner: ObjectStorage, o: { failPutFor?: string; corruptGetFor?: string }): ObjectStorage {
  return {
    provider: inner.provider, exists: (k) => inner.exists(k), delete: (k) => inner.delete(k),
    put: async (k, b, opts) => { if (o.failPutFor === k) throw new Error("disk full"); return inner.put(k, b, opts); },
    get: async (k) => { const r = await inner.get(k); return r && o.corruptGetFor === k ? { ...r, body: Buffer.concat([r.body, Buffer.from("!")]) } : r; },
  };
}

describe.each(targets)("storage migration: database -> %s", (_n, makeTarget) => {
  it("copies every file byte for byte, verifies it, switches the provider, and leaves the source alone", async () => {
    const { rows } = await seed();
    const target = await makeTarget();
    const before = await rows();
    const r = await migrateStorage({ db: prisma, from: source, to: target });
    expect(r).toMatchObject({ scanned: 4, migrated: 4, alreadyOnTarget: 0, missingAtSource: [], hashMismatch: [], failed: [], dryRun: false });
    for (const a of before) {
      const t = await target.get(a.storageKey);
      expect(sha256(t!.body)).toBe(a.sha256);
      expect(t!.contentType).toBe(a.contentType);
      expect(await source.exists(a.storageKey)).toBe(true); // nothing deleted
    }
    expect((await rows()).every((a) => a.storageProvider === target.provider)).toBe(true);
    expect(r.bytes).toBe(before.reduce((n, a) => n + a.sizeBytes, 0));
  });

  it("downloads work during and after: each file is read from the provider its row names", async () => {
    const { owner, ids } = await seed();
    const target = await makeTarget();
    await migrateStorage({ db: prisma, from: source, to: target, limit: 2 }); // half way
    const rows = await prisma.attachment.findMany({ orderBy: { id: "asc" } });
    expect(new Set(rows.map((a) => a.storageProvider))).toEqual(new Set(["database", target.provider]));
    const deps = { ...srcDeps(), storageFor: (p: string) => (p === "database" ? source : target) } as AttachmentDeps;
    for (const id of ids) expect((await readAttachment(deps, owner, id)).body.length).toBeGreaterThan(0);
  });

  it("is resumable and idempotent: a second run finds nothing to do; a trial run of 2 then the rest ends in the same place", async () => {
    await seed();
    const target = await makeTarget();
    expect((await migrateStorage({ db: prisma, from: source, to: target, limit: 2 })).migrated).toBe(2);
    expect((await migrateStorage({ db: prisma, from: source, to: target })).migrated).toBe(2);
    expect(await migrateStorage({ db: prisma, from: source, to: target })).toMatchObject({ scanned: 0, migrated: 0 });
  });

  it("a dry run verifies and reports but changes nothing anywhere", async () => {
    const { rows } = await seed();
    const target = await makeTarget();
    const r = await migrateStorage({ db: prisma, from: source, to: target, dryRun: true });
    expect(r).toMatchObject({ scanned: 4, migrated: 4, dryRun: true });
    expect((await rows()).every((a) => a.storageProvider === "database")).toBe(true);
    for (const a of await rows()) expect(await target.exists(a.storageKey)).toBe(false);
  });

  it("an object that is already on the target with identical bytes is not rewritten, only switched; different bytes are replaced with the right ones", async () => {
    const { rows } = await seed(2);
    const target = await makeTarget();
    const [a, b] = await rows();
    await target.put(a.storageKey, (await source.get(a.storageKey))!.body, { contentType: a.contentType });
    await target.put(b.storageKey, Buffer.from("stale or partial upload"), { contentType: "text/plain" });
    expect(await migrateStorage({ db: prisma, from: source, to: target })).toMatchObject({ migrated: 1, alreadyOnTarget: 1, failed: [] });
    expect(sha256((await target.get(b.storageKey))!.body)).toBe(b.sha256);
  });

  it("problem files are reported and left alone while everything else still moves: missing at source, wrong bytes, target write failure, bad read-back", async () => {
    const { rows } = await seed();
    const target = await makeTarget();
    const [missing, corrupt, putFails, badCopy] = await rows();
    await prisma.storedObject.delete({ where: { key: missing.storageKey } });
    await prisma.attachment.update({ where: { id: corrupt.id }, data: { sha256: "0".repeat(64) } });
    const flaky = sabotage(target, { failPutFor: putFails.storageKey, corruptGetFor: badCopy.storageKey });
    const r = await migrateStorage({ db: prisma, from: source, to: flaky });
    expect(r.missingAtSource).toEqual([missing.id]);
    expect(r.hashMismatch).toEqual([corrupt.id]);
    expect(r.failed.map((f) => f.id).sort()).toEqual([putFails.id, badCopy.id].sort());
    expect(r.migrated).toBe(0);
    expect((await rows()).every((a) => a.storageProvider === "database")).toBe(true); // nobody was switched to a copy that is not good
    expect(JSON.stringify(r)).not.toMatch(/SECRET|password/i);
  });

  it("purged rows are skipped, and the same provider on both sides is refused", async () => {
    const { rows } = await seed(2);
    const target = await makeTarget();
    const [a] = await rows();
    await prisma.attachment.update({ where: { id: a.id }, data: { storageKey: `purged/${a.id}`, status: "deleted" } });
    expect((await migrateStorage({ db: prisma, from: source, to: target })).scanned).toBe(1);
    await expect(migrateStorage({ db: prisma, from: source, to: source })).rejects.toThrow(/same provider/);
  });

  it("two runs at the same time switch each file once and report no failures", async () => {
    await seed();
    const target = await makeTarget();
    const [x, y] = await Promise.all([migrateStorage({ db: prisma, from: source, to: target }), migrateStorage({ db: prisma, from: source, to: target })]);
    expect(x.failed).toEqual([]);
    expect(y.failed).toEqual([]);
    expect((await prisma.attachment.findMany()).every((a) => a.storageProvider === target.provider)).toBe(true);
    expect(x.migrated + y.migrated + x.alreadyOnTarget + y.alreadyOnTarget).toBeGreaterThanOrEqual(4);
  });

  it("purging the source: only files already verified on the target lose their old copy; a damaged target copy keeps the source; unmigrated files are untouched", async () => {
    const { rows } = await seed();
    const target = await makeTarget();
    await migrateStorage({ db: prisma, from: source, to: target, limit: 3 }); // one file stays on the database
    const all = await rows();
    const onTarget = all.filter((a) => a.storageProvider === target.provider);
    const left = all.find((a) => a.storageProvider === "database")!;
    await target.put(onTarget[0].storageKey, Buffer.from("damaged"), { contentType: "x/y" }); // someone damaged one copy
    const r = await purgeMigratedSource({ db: prisma, source, target });
    expect(r).toMatchObject({ purged: 2, skippedMismatch: [onTarget[0].id], failed: [] });
    expect(await source.exists(onTarget[0].storageKey)).toBe(true); // the only good copy is kept
    expect(await source.exists(onTarget[1].storageKey)).toBe(false);
    expect(await source.exists(left.storageKey)).toBe(true);
    expect((await purgeMigratedSource({ db: prisma, source, target })).purged).toBe(0);
  });
});
