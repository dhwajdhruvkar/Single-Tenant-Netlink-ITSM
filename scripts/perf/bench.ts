// Local performance and security tooling (see docs/modules/hardening.md). Refuses to run against anything but the local `itsm_perf` database.
import { PrismaClient } from "@prisma/client";
import type { Actor } from "@/modules/identity/actor";
import { searchLocal } from "@/modules/directory/searchService";
import { listNotifications } from "@/modules/notifications/inbox";
import { reportSummary } from "@/modules/reporting/queries";
import { exportTicketsCsv } from "@/modules/reporting/export";
import { autoCloseResolved } from "@/modules/tickets/autoClose";
import { getTicketDetail } from "@/modules/tickets/detail";
import { listTickets, type View } from "@/modules/tickets/list";
import { allocateTicketNumber } from "@/modules/tickets/reference";

if (!/localhost:5432\/itsm_perf$/.test(process.env.DATABASE_URL ?? "")) throw new Error("perf DB only");
const prisma = new PrismaClient();
const actorOf = async (role: string, skip = 0): Promise<Actor> => {
  const a = await prisma.userAccount.findFirstOrThrow({ where: { role: role as never }, orderBy: { employeeId: "asc" }, skip, include: { employee: { include: { groupMemberships: { include: { group: true } } } } } });
  return { employeeId: a.employeeId, userAccountId: a.id, role: role as never, groupIds: a.employee.groupMemberships.map((m) => m.groupId), triageGroupIds: a.employee.groupMemberships.filter((m) => m.group.isTriage).map((m) => m.groupId) };
};
const pct = (xs: number[], p: number) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];
const rows: [string, number, number, number][] = [];
async function bench(name: string, fn: () => Promise<unknown>, n = 25) {
  await fn(); // warm
  const t: number[] = [];
  for (let i = 0; i < n; i++) { const s = performance.now(); await fn(); t.push(performance.now() - s); }
  rows.push([name, pct(t, 50), pct(t, 95), Math.max(...t)]);
}
async function main() {
  const agent = await actorOf("agent", 8); // member of a non-triage group
  const triage = await actorOf("agent", 0);
  const mgr = await actorOf("manager");
  const emp = await actorOf("employee", 3);
  const q = (view: View, over: object = {}) => ({ view, page: 1, pageSize: 25, sortBy: "createdAt" as const, sortDir: "desc" as const, ...over });
  const ref = (await prisma.ticket.findFirstOrThrow({ where: { requesterEmployeeId: emp.employeeId } })).reference;
  const now = new Date();
  const day = 86_400_000;

  await bench("agent queue: my groups, page 1", () => listTickets(prisma, agent, q("groups")));
  await bench("agent queue: my groups, page 40 (deep)", () => listTickets(prisma, agent, q("groups", { page: 40 })));
  await bench("agent queue: assigned to me", () => listTickets(prisma, agent, q("assigned")));
  await bench("agent queue: filter status+priority", () => listTickets(prisma, agent, q("groups", { status: ["in_progress"], priority: ["p1", "p2"] })));
  await bench("triage: unassigned", () => listTickets(prisma, triage, q("unassigned")));
  await bench("agent queue: breaching soon", () => listTickets(prisma, agent, q("breaching")));
  await bench("manager: all tickets, page 1", () => listTickets(prisma, mgr, q("all")));
  await bench("manager: all, sort by resolution due", () => listTickets(prisma, mgr, q("all", { sortBy: "resolveDueAt", sortDir: "asc" })));
  await bench("manager: all, text search 'printer'", () => listTickets(prisma, mgr, q("all", { q: "printer" })));
  await bench("manager: all, search by reference prefix", () => listTickets(prisma, mgr, q("all", { q: "INC00004" })));
  await bench("employee: my tickets", () => listTickets(prisma, emp, q("mine")));
  await bench("ticket detail + conversation", () => getTicketDetail(prisma, emp, ref));
  await bench("notifications: unread list", () => listNotifications(prisma, emp, { limit: 20, unreadOnly: true }));
  await bench("directory search 'person 01'", () => searchLocal(prisma, "person 01", 10));
  await bench("report summary, 30 days (manager)", () => reportSummary(prisma, mgr, { from: new Date(now.getTime() - 30 * day), to: new Date(now.getTime() + day) }), 10);
  await bench("report summary, 365 days (manager)", () => reportSummary(prisma, mgr, { from: new Date(now.getTime() - 365 * day), to: new Date(now.getTime() + day) }), 8);
  await bench("report summary, 30 days (agent team)", () => reportSummary(prisma, agent, { from: new Date(now.getTime() - 30 * day), to: new Date(now.getTime() + day) }), 10);
  await bench("CSV export, first page of 1000", async () => { let k = 0; for await (const c of exportTicketsCsv(prisma, mgr, { from: new Date(now.getTime() - 365 * day), to: new Date(now.getTime() + day) })) { void c; if (++k === 2) break; } }, 10);
  
  await bench("auto-close sweep (nothing due)", () => autoCloseResolved(prisma, new Date(now.getTime() - 400 * day)), 8);
  await bench("allocate ticket number", () => allocateTicketNumber(prisma), 40);

  console.log("\n" + "operation".padEnd(48) + "p50 ms".padStart(9) + "p95 ms".padStart(9) + "max ms".padStart(9));
  for (const [n, a, b, c] of rows) console.log(n.padEnd(48) + a.toFixed(1).padStart(9) + b.toFixed(1).padStart(9) + c.toFixed(1).padStart(9));
}
main().finally(() => prisma.$disconnect());
