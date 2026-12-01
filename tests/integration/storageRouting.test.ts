import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DatabaseStorage } from "@/modules/attachments/providers/databaseStorage";
import { LocalDiskStorage } from "@/modules/attachments/providers/localDiskStorage";
import type { ObjectStorage, StorageProviderName } from "@/modules/attachments/ports";
import { cleanupAttachments, linkStagedAttachments, readAttachment, stageAttachment, type AttachmentDeps } from "@/modules/attachments/service";
import { fixedClock } from "@/platform/clock";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { PNG } from "../support/files";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
const dirs: string[] = [];
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))); await disconnect(); });

// A deployment that is part-way through a storage migration: new files go to one provider, old files still live in another.
async function mixed() {
  await import("node:fs/promises").then((fs) => fs.mkdir("storage-local", { recursive: true }));
  const dir = await mkdtemp(join("storage-local", "route-"));
  dirs.push(dir);
  const db = new DatabaseStorage(prisma), disk = new LocalDiskStorage(dir);
  const calls: string[] = [];
  const wrap = (s: ObjectStorage): ObjectStorage => ({ provider: s.provider, put: (...a) => { calls.push(`${s.provider}.put`); return s.put(...a); }, get: (k) => { calls.push(`${s.provider}.get`); return s.get(k); }, delete: (k) => { calls.push(`${s.provider}.delete`); return s.delete(k); }, exists: (k) => s.exists(k) });
  const by: Record<string, ObjectStorage> = { database: wrap(db), local: wrap(disk) };
  const deps = (newFilesGoTo: "database" | "local"): AttachmentDeps => ({ db: prisma, storage: by[newFilesGoTo], storageFor: (p: StorageProviderName) => by[p], keyEnv: "local", maxBytes: 4 * 1024 * 1024, clock: fixedClock(new Date("2026-03-04T10:00:00Z")) });
  return { deps, calls };
}

describe("attachments follow their own provider", () => {
  it("an old file is still served from where it lives after new files start going somewhere else", async () => {
    const { deps, calls } = await mixed();
    const owner = await W.actor("employee");
    const t = await W.ticket({ requester: owner });
    const old = await stageAttachment(deps("database"), owner, { fileName: "old.png", declaredType: "image/png", bytes: PNG });
    const fresh = await stageAttachment(deps("local"), owner, { fileName: "new.png", declaredType: "image/png", bytes: PNG });
    await prisma.$transaction((tx) => linkStagedAttachments(tx, { actorEmployeeId: owner.employeeId, ids: [old.id, fresh.id], ticketId: t.id, now: new Date("2026-03-04T10:00:00Z") }));
    expect((await prisma.attachment.findMany({ orderBy: { createdAt: "asc" } })).map((a) => a.storageProvider)).toEqual(["database", "local"]);
    calls.length = 0;
    const d = deps("local"); // the configuration now says "local" for everything new
    expect(Buffer.compare((await readAttachment(d, owner, old.id)).body, PNG)).toBe(0);
    expect(Buffer.compare((await readAttachment(d, owner, fresh.id)).body, PNG)).toBe(0);
    expect(calls).toEqual(["database.get", "local.get"]); // each file was read from its own provider
  });

  it("without routing (a single-provider setup) everything uses the one configured storage", async () => {
    const { deps } = await mixed();
    const owner = await W.actor("employee");
    const d = { ...deps("database"), storageFor: undefined };
    const a = await stageAttachment(d, owner, { fileName: "x.png", declaredType: "image/png", bytes: PNG });
    const t = await W.ticket({ requester: owner });
    await prisma.$transaction((tx) => linkStagedAttachments(tx, { actorEmployeeId: owner.employeeId, ids: [a.id], ticketId: t.id, now: new Date("2026-03-04T10:00:00Z") }));
    expect((await readAttachment(d, owner, a.id)).fileName).toBe("x.png");
  });

  it("cleanup removes each stale object from the provider that holds it", async () => {
    const { deps, calls } = await mixed();
    const owner = await W.actor("employee");
    await stageAttachment(deps("database"), owner, { fileName: "a.png", declaredType: "image/png", bytes: PNG });
    await stageAttachment(deps("local"), owner, { fileName: "b.png", declaredType: "image/png", bytes: PNG });
    calls.length = 0;
    const later = { ...deps("local"), clock: fixedClock(new Date("2026-03-06T10:00:00Z")) }; // two days on: staged uploads are stale
    expect(await cleanupAttachments(later)).toEqual({ stagedRemoved: 2, deletedPurged: 0 });
    expect(calls.sort()).toEqual(["database.delete", "local.delete"]);
    expect(await prisma.attachment.count()).toBe(0);
  });
});
