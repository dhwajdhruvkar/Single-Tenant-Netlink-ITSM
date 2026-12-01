// Move attachment bytes between storage providers (Phase 16; INFRASTRUCTURE_AND_DEPLOYMENT section 5).
//
//   npx tsx scripts/migrate-storage.ts --from database --to s3 --dry-run          # look, change nothing
//   npx tsx scripts/migrate-storage.ts --from database --to s3 --limit 20 --yes    # a small real trial
//   npx tsx scripts/migrate-storage.ts --from database --to s3 --yes               # the whole thing (safe to re-run)
//   npx tsx scripts/migrate-storage.ts --from database --to s3 --purge-source --i-have-owner-approval --confirm-database <name>@<host>
//
// The environment is the application's own (DATABASE_URL, S3_*, AZURE_*): the TARGET provider's settings must be present. A run copies, verifies and then
// switches each file's provider; it NEVER deletes anything. Deleting the source copies is the separate --purge-source step, which needs the owner's
// approval flag AND the database named exactly as `<database>@<host>` of DATABASE_URL, and is refused without both.
import { PrismaClient } from "@prisma/client";
import { migrateStorage, purgeMigratedSource } from "@/modules/attachments/migrate";
import { storageFor } from "@/platform/storage";

type Name = "database" | "s3" | "azure_blob" | "local";
const NAMES: Name[] = ["database", "s3", "azure_blob", "local"];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const die = (msg: string): never => { console.error(`migrate-storage: ${msg}`); process.exit(2); };

async function main() {
  const from = arg("from") as Name, to = arg("to") as Name;
  if (!NAMES.includes(from) || !NAMES.includes(to)) die(`--from and --to must each be one of ${NAMES.join(", ")}`);
  if (from === to) die("--from and --to are the same provider");
  const url = new URL(process.env.DATABASE_URL ?? die("DATABASE_URL is not set"));
  const where = `${url.pathname.slice(1)}@${url.hostname}`;
  const db = new PrismaClient();
  const source = storageFor(from), target = storageFor(to);

  try {
    if (flag("purge-source")) {
      if (!flag("i-have-owner-approval")) die("--purge-source deletes data and needs --i-have-owner-approval (the owner's written approval).");
      if (arg("confirm-database") !== where) die(`--purge-source needs --confirm-database ${where} (the database named in DATABASE_URL, exactly).`);
      console.error(`Purging source copies from ${from} for files already verified on ${to}, in ${where}...`);
      const r = await purgeMigratedSource({ db, source, target });
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.failed.length || r.skippedMismatch.length || r.skippedNotOnTarget.length ? 1 : 0);
    }

    const pending = await db.attachment.aggregate({ where: { storageProvider: from, NOT: { storageKey: { startsWith: "purged/" } } }, _count: true, _sum: { sizeBytes: true } });
    const dry = flag("dry-run");
    console.error(`${dry ? "DRY RUN: " : ""}${pending._count} file(s), ${((pending._sum.sizeBytes ?? 0) / 1048576).toFixed(1)} MB on ${from} in ${where}; target ${to}.`);
    if (!dry && !flag("yes")) die("add --yes to copy for real (or --dry-run to look first).");
    const limit = arg("limit") ? Number(arg("limit")) : undefined;
    if (limit !== undefined && !(limit > 0)) die("--limit must be a positive number");
    const r = await migrateStorage({ db, from: source, to: target, dryRun: dry, limit, onProgress: (p) => { if (p.scanned % 100 === 0) console.error(`  ${p.scanned} looked at, ${p.migrated + p.alreadyOnTarget} moved, ${p.failed.length + p.hashMismatch.length + p.missingAtSource.length} problems`); } });
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.failed.length || r.hashMismatch.length || r.missingAtSource.length ? 1 : 0);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error("migrate-storage failed:", (e as Error).message); process.exit(1); });
