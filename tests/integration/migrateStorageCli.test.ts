import { spawnSync } from "node:child_process";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DatabaseStorage } from "@/modules/attachments/providers/databaseStorage";
import { stageAttachment } from "@/modules/attachments/service";
import { DEFAULT_TEST_DATABASE_URL, disconnect, resetDatabase, testPrisma } from "./setup";
import { TSX_CLI } from "../support/cli";
import { PNG } from "../support/files";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });

const URL_ = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
const where = `${new URL(URL_).pathname.slice(1)}@${new URL(URL_).hostname}`;
const run = (...args: string[]) => spawnSync(process.execPath, [TSX_CLI, "scripts/migrate-storage.ts", ...args], { encoding: "utf8", env: { ...process.env, DATABASE_URL: URL_, DIRECT_URL: URL_, STORAGE_LOCAL_DIR: "storage-local/cli-test", APP_ENV: "local" }, timeout: 90_000 });

describe("scripts/migrate-storage.ts", () => {
  it("refuses bad arguments with exit code 2 and says why", () => {
    for (const [args, msg] of [[[], /--from and --to/], [["--from", "database", "--to", "database"], /same provider/], [["--from", "database", "--to", "tape"], /--from and --to/], [["--from", "database", "--to", "local"], /add --yes/], [["--from", "database", "--to", "local", "--dry-run", "--limit", "0"], /positive/]] as const) {
      const r = run(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.stderr).toMatch(msg);
    }
  });

  it("the destructive purge needs the owner's approval flag AND the database named exactly", () => {
    let r = run("--from", "database", "--to", "local", "--purge-source");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/owner-approval/);
    r = run("--from", "database", "--to", "local", "--purge-source", "--i-have-owner-approval");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`--confirm-database ${where}`);
    r = run("--from", "database", "--to", "local", "--purge-source", "--i-have-owner-approval", "--confirm-database", "some_other_db@elsewhere");
    expect(r.status).toBe(2);
  });

  it("a dry run reports the plan as JSON and changes nothing; a real run needs --yes and then moves the files", async () => {
    const owner = await W.actor("employee");
    await stageAttachment({ db: prisma, storage: new DatabaseStorage(prisma), keyEnv: "local", maxBytes: 4 * 1024 * 1024 }, owner, { fileName: "a.png", declaredType: "image/png", bytes: PNG });
    const dry = run("--from", "database", "--to", "local", "--dry-run");
    expect(dry.status, dry.stderr).toBe(0);
    expect(JSON.parse(dry.stdout)).toMatchObject({ scanned: 1, migrated: 1, dryRun: true, failed: [] });
    expect(dry.stderr).toContain("DRY RUN");
    expect((await prisma.attachment.findFirstOrThrow()).storageProvider).toBe("database");
    const real = run("--from", "database", "--to", "local", "--yes");
    expect(real.status, real.stderr).toBe(0);
    expect(JSON.parse(real.stdout)).toMatchObject({ migrated: 1, dryRun: false });
    expect((await prisma.attachment.findFirstOrThrow()).storageProvider).toBe("local");
    expect(JSON.parse(run("--from", "database", "--to", "local", "--yes").stdout)).toMatchObject({ scanned: 0 }); // nothing left: safe to re-run
  });
});
