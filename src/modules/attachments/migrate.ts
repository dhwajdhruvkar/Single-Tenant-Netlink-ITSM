import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { ObjectStorage } from "./ports";

// Moves attachment bytes from one storage provider to another (database -> S3/Azure when leaving Neon). Rules, all tested:
//  - COPY, VERIFY, THEN FLIP, one file at a time: the bytes are read from the source, checked against the size and SHA-256 recorded when the file was uploaded,
//    written to the target under the SAME key, read back and checked again, and only then is the row's provider switched (a conditional update, so two runs
//    cannot fight). Until that moment nothing has changed for anyone.
//  - Nothing is deleted by a migration run. The source copy stays until `purgeMigratedSource` is run separately, after the owner approves.
//  - Idempotent and resumable: rows already on the target are not touched; a target object that already holds identical bytes is not rewritten; a run that stops
//    half-way is simply run again. Each file's outcome is independent: one bad file never stops the rest.
//  - Files that cannot be migrated safely are REPORTED, never guessed at: missing at the source, or bytes that do not match the recorded hash.

export interface MigrateOptions {
  db: PrismaClient;
  from: ObjectStorage;
  to: ObjectStorage;
  batchSize?: number;
  /** stop after this many files have been looked at (for a trial run) */
  limit?: number;
  /** read and verify the source, report what would happen, change nothing */
  dryRun?: boolean;
  onProgress?: (r: MigrateReport) => void;
}

export interface MigrateReport {
  scanned: number;
  migrated: number;
  /** the target already held identical bytes; only the row was switched */
  alreadyOnTarget: number;
  missingAtSource: string[];
  hashMismatch: string[];
  failed: { id: string; error: string }[];
  bytes: number;
  dryRun: boolean;
}

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const PURGED = "purged/";

export async function migrateStorage(opts: MigrateOptions): Promise<MigrateReport> {
  if (opts.from.provider === opts.to.provider) throw new Error("The source and the target are the same provider.");
  const report: MigrateReport = { scanned: 0, migrated: 0, alreadyOnTarget: 0, missingAtSource: [], hashMismatch: [], failed: [], bytes: 0, dryRun: opts.dryRun === true };
  const batch = opts.batchSize ?? 100;
  let cursor: string | undefined;

  for (;;) {
    const rows = await opts.db.attachment.findMany({
      where: { storageProvider: opts.from.provider, NOT: { storageKey: { startsWith: PURGED } } },
      orderBy: { id: "asc" }, take: batch, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, storageKey: true, sha256: true, sizeBytes: true },
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;

    for (const row of rows) {
      if (opts.limit !== undefined && report.scanned >= opts.limit) return report;
      report.scanned++;
      try {
        const src = await opts.from.get(row.storageKey);
        if (!src) { report.missingAtSource.push(row.id); continue; }
        if (src.body.length !== row.sizeBytes || sha256(src.body) !== row.sha256) { report.hashMismatch.push(row.id); continue; }

        const existing = await opts.to.get(row.storageKey);
        const identical = existing !== null && sha256(existing.body) === row.sha256;
        if (opts.dryRun) {
          if (identical) report.alreadyOnTarget++;
          else report.migrated++;
          report.bytes += src.body.length;
          continue;
        }

        if (!identical) {
          await opts.to.put(row.storageKey, src.body, { contentType: src.contentType });
          const back = await opts.to.get(row.storageKey);
          if (!back || sha256(back.body) !== row.sha256) throw new Error("the copy did not read back identical");
        }
        const flipped = await opts.db.attachment.updateMany({ where: { id: row.id, storageProvider: opts.from.provider }, data: { storageProvider: opts.to.provider } });
        if (flipped.count === 1) {
          if (identical) report.alreadyOnTarget++;
          else report.migrated++;
          report.bytes += src.body.length;
        }
      } catch (e) {
        report.failed.push({ id: row.id, error: (e as Error).message.slice(0, 200) });
      }
      opts.onProgress?.(report);
    }
  }
  return report;
}

export interface PurgeReport { checked: number; purged: number; skippedNotOnTarget: string[]; skippedMismatch: string[]; failed: { id: string; error: string }[] }

/**
 * Deletes source copies of files that have ALREADY been migrated: for each row now on the target, the target is re-read and re-verified first, and only
 * then is the source object removed. A destructive step: callers must require explicit approval (the CLI does). Rows still on the source are never touched.
 */
export async function purgeMigratedSource(opts: { db: PrismaClient; source: ObjectStorage; target: ObjectStorage; batchSize?: number }): Promise<PurgeReport> {
  const out: PurgeReport = { checked: 0, purged: 0, skippedNotOnTarget: [], skippedMismatch: [], failed: [] };
  let cursor: string | undefined;
  for (;;) {
    const rows = await opts.db.attachment.findMany({
      where: { storageProvider: opts.target.provider, NOT: { storageKey: { startsWith: PURGED } } },
      orderBy: { id: "asc" }, take: opts.batchSize ?? 100, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, storageKey: true, sha256: true, sizeBytes: true },
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const row of rows) {
      try {
        if (!(await opts.source.exists(row.storageKey))) continue; // nothing left to remove
        out.checked++;
        const t = await opts.target.get(row.storageKey);
        if (!t) { out.skippedNotOnTarget.push(row.id); continue; }
        if (t.body.length !== row.sizeBytes || sha256(t.body) !== row.sha256) { out.skippedMismatch.push(row.id); continue; }
        if (await opts.source.delete(row.storageKey)) out.purged++;
      } catch (e) {
        out.failed.push({ id: row.id, error: (e as Error).message.slice(0, 200) });
      }
    }
  }
  return out;
}
