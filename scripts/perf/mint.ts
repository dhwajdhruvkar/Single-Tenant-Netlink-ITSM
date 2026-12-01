// Local performance and security tooling (see docs/modules/hardening.md). Refuses to run against anything but the local `itsm_perf` database.
import { PrismaClient } from "@prisma/client";
import { encode } from "next-auth/jwt";
if (!/localhost:5432\/itsm_perf$/.test(process.env.DATABASE_URL ?? "")) throw new Error("perf DB only");
const prisma = new PrismaClient();
async function main() {
  const accounts = await prisma.userAccount.findMany({ include: { employee: { include: { groupMemberships: true } } }, orderBy: { employeeId: "asc" } });
  const tok = (a: (typeof accounts)[number]) => encode({ token: { uaid: a.id, eid: a.employeeId, sv: a.sessionVersion }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token", maxAge: 7200 });
  const out: { agents: string[]; managers: string[]; employees: { token: string; ref: string }[] } = { agents: [], managers: [], employees: [] };
  for (const a of accounts.filter((x) => x.role === "agent")) out.agents.push(await tok(a));
  for (const a of accounts.filter((x) => x.role === "manager")) out.managers.push(await tok(a));
  for (const a of accounts.filter((x) => x.role === "employee").slice(0, 300)) {
    const t = await prisma.ticket.findFirst({ where: { requesterEmployeeId: a.employeeId, archivedAt: null }, select: { reference: true } });
    if (t) out.employees.push({ token: await tok(a), ref: t.reference });
  }
  console.log(JSON.stringify(out));
}
main().finally(() => prisma.$disconnect());
