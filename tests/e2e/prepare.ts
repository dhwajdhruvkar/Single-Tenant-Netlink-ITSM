import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { PRISMA_CLI } from "../support/cli";
import { assertLocalTestDatabase, resetDatabase } from "../integration/setup";

// Run by the web server command before `next start` (Playwright starts the server before global setup). Creates (if needed), migrates and empties the disposable e2e database. Refuses anything that is not a local database named *_test.
async function prepare() {
  const url = process.env.E2E_DATABASE_URL!;
  assertLocalTestDatabase(url);
  const name = new URL(url).pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const maintenance = new PrismaClient({ datasourceUrl: admin.toString() });
  try {
    const exists = await maintenance.$queryRawUnsafe<{ n: number }[]>(`SELECT 1 AS n FROM pg_database WHERE datname = '${name.replace(/'/g, "")}'`);
    if (exists.length === 0) await maintenance.$executeRawUnsafe(`CREATE DATABASE "${name.replace(/"/g, "")}"`);
  } finally {
    await maintenance.$disconnect();
  }
  execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], { stdio: "pipe", env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url } });
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    await resetDatabase(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

prepare().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
