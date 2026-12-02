import { Prisma } from "@prisma/client";

// Time values in hand-written SQL. Every timestamp column is `timestamp` WITHOUT time zone and holds UTC (the ORM writes it so).
// A JavaScript Date bound into raw SQL arrives as `timestamptz`, and now() is `timestamptz` too: comparing either with those columns,
// or storing it in one, would convert through the database session's time zone. Always wrap them with these.

/** A Date as the UTC wall-clock value the columns hold. */
export const utc = (d: Date) => Prisma.sql`(${d}::timestamptz AT TIME ZONE 'UTC')`;

/** The database's current time, as UTC wall-clock. */
export const utcNow = Prisma.sql`(now() AT TIME ZONE 'UTC')`;
