import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script shared with CI
import { lintMigrationSql, lintMigrationsDir } from "../../../scripts/ci/migrationLint.mjs";

describe("migration lint", () => {
  it.each([
    ['DROP TABLE "Ticket";', ["DROP TABLE"]],
    ['ALTER TABLE "Ticket" DROP COLUMN "subject";', ["DROP COLUMN"]],
    ['TRUNCATE "Job";', ["TRUNCATE"]],
    ['ALTER TABLE "Ticket" ALTER COLUMN "number" TYPE integer;', ["ALTER COLUMN ... TYPE"]],
    ['ALTER TABLE "Ticket" ALTER COLUMN "number" SET DATA TYPE integer;', ["ALTER COLUMN ... TYPE"]],
    ['DELETE FROM "Job";', ["DELETE without WHERE"]],
    ['drop table "x"; truncate "y";', ["DROP TABLE", "TRUNCATE"]],
  ])("flags %s", (sql, found) => expect(lintMigrationSql(sql)).toEqual(found));

  it.each([
    'CREATE TABLE "A" (id int);',
    'ALTER TABLE "A" ADD COLUMN "b" text;',
    'CREATE INDEX "i" ON "A"("b");',
    'DELETE FROM "A" WHERE "id" = 1;',
    '-- DROP TABLE "A" is mentioned in a comment only\nSELECT 1;',
    '/* TRUNCATE "A" */ SELECT 1;',
  ])("allows %s", (sql) => expect(lintMigrationSql(sql)).toEqual([]));

  it("accepts a destructive statement with a reviewed marker, but not an empty marker", () => {
    expect(lintMigrationSql('-- reviewed-destructive: ITSM-123 column was never used\nALTER TABLE "A" DROP COLUMN "b";')).toEqual([]);
    expect(lintMigrationSql('-- reviewed-destructive:\nALTER TABLE "A" DROP COLUMN "b";')).toEqual(["DROP COLUMN"]);
  });

  it("the repository's own migrations pass", () => expect(lintMigrationsDir("prisma/migrations")).toEqual([]));

  it("a directory with an unreviewed drop fails and names the migration", () => {
    const d = mkdtempSync(join(tmpdir(), "mig-"));
    mkdirSync(join(d, "0009_bad"));
    writeFileSync(join(d, "0009_bad", "migration.sql"), 'DROP TABLE "Ticket";');
    expect(lintMigrationsDir(d)).toEqual([{ migration: "0009_bad", found: ["DROP TABLE"] }]);
  });
});
