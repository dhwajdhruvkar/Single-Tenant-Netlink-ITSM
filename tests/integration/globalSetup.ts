import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { PRISMA_CLI } from "../support/cli";
import { testDatabaseTimeZone, testDatabaseUrl } from "./setup";

// Apply the repository's migrations to the local test database before any integration test runs, and give that database a
// non-UTC default time zone: a company PostgreSQL may well have one, and the application's results must not depend on it.
export default async function globalSetup() {
  const url = testDatabaseUrl(); // throws unless local and *_test
  execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
  });
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const name = decodeURIComponent(new URL(url).pathname.slice(1));
    await db.$executeRawUnsafe(`ALTER DATABASE "${name.replace(/"/g, "")}" SET timezone = '${testDatabaseTimeZone()}'`);
  } finally {
    await db.$disconnect();
  }
}
