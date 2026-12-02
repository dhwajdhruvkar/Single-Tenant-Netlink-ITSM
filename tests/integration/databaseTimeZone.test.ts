import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { dbRateLimiter } from "@/platform/rateLimit/dbRateLimit";
import { disconnect, resetDatabase, testDatabaseTimeZone, testPrisma } from "./setup";

// Timestamps are stored as UTC in columns without a time zone. Neither the database's default time zone nor the session's may change
// what is stored or compared. The rest of the suite runs against the same non-UTC database (see globalSetup).
const prisma = testPrisma();
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });

const near = (actual: Date, expected: number) => expect(Math.abs(actual.getTime() - expected)).toBeLessThan(30_000);

describe("the database time zone", () => {
  it("these tests run with the configured time zone (Asia/Kolkata unless overridden)", async () => {
    const [row] = await prisma.$queryRaw<{ zone: string }[]>`SELECT current_setting('TimeZone') AS zone`;
    expect(row.zone).toBe(testDatabaseTimeZone());
  });

  it("stores a rate-limit window in UTC", async () => {
    await dbRateLimiter(prisma).check({ key: "tz", limit: 5, windowSeconds: 600 });
    near((await prisma.rateLimitBucket.findUniqueOrThrow({ where: { key: "tz" } })).resetAt, Date.now() + 600_000);
  });

  it("stores a job's default timestamps in UTC", async () => {
    const job = await prisma.job.create({ data: { kind: "tz.check", payload: {} } });
    near(job.createdAt, Date.now());
    near(job.runAfter, Date.now());
  });
});
