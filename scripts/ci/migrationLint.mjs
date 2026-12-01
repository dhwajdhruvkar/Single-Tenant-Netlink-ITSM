// Destructive-change lint for Prisma migrations (docs/planning/TESTING_STRATEGY.md section 6).
// A migration that drops, truncates or retypes needs a `-- reviewed-destructive: <issue or reason>` line in the same file, so a person has
// looked at it on purpose. Exported for the unit test; run as `node scripts/ci/migrationLint.mjs` (CI does).
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const DESTRUCTIVE = [
  [/\bDROP\s+TABLE\b/i, "DROP TABLE"],
  [/\bDROP\s+COLUMN\b/i, "DROP COLUMN"],
  [/\bDROP\s+(SCHEMA|DATABASE|TYPE)\b/i, "DROP SCHEMA/DATABASE/TYPE"],
  [/\bTRUNCATE\b/i, "TRUNCATE"],
  [/\bALTER\s+COLUMN\b[^;]*\b(SET\s+DATA\s+)?TYPE\b/i, "ALTER COLUMN ... TYPE"],
  [/\bDELETE\s+FROM\b(?![^;]*\bWHERE\b)/i, "DELETE without WHERE"],
];
export const MARKER = /^[ \t]*--[ \t]*reviewed-destructive:[ \t]*\S+/im;

/** Strip SQL comments so a commented-out statement or a prose mention does not count. */
const code = (sql) => sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

export function lintMigrationSql(sql) {
  const body = code(sql);
  const found = DESTRUCTIVE.filter(([re]) => re.test(body)).map(([, name]) => name);
  return found.length === 0 || MARKER.test(sql) ? [] : found;
}

export function lintMigrationsDir(dir) {
  const problems = [];
  for (const name of readdirSync(dir)) {
    const file = join(dir, name, "migration.sql");
    if (!existsSync(file)) continue;
    const found = lintMigrationSql(readFileSync(file, "utf8"));
    if (found.length) problems.push({ migration: name, found });
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = lintMigrationsDir(process.argv[2] ?? "prisma/migrations");
  for (const p of problems) console.error(`${p.migration}: ${p.found.join(", ")} without a "-- reviewed-destructive: <reason>" line`);
  if (problems.length) process.exit(1);
  console.log("migration lint: no unreviewed destructive statements");
}
