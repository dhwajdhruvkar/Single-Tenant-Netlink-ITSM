// Local performance and security tooling (see docs/modules/hardening.md). Refuses to run against anything but the local `itsm_perf` database.
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { formatReference } from "@/modules/tickets/reference";

const url = process.env.DATABASE_URL ?? "";
if (!/localhost:5432\/itsm_perf$/.test(url)) throw new Error("perf seed runs against the local itsm_perf database only");
const prisma = new PrismaClient();
const N = Number(process.env.TICKETS ?? 50_000);
const rnd = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(a: T[]) => a[rnd(a.length)];
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));
const DAY = 86_400_000;

async function main() {
  const now = Date.now();
  const groups = await Promise.all(Array.from({ length: 8 }, (_, i) => prisma.assignmentGroup.create({ data: { name: `Group ${i + 1}`, isTriage: i === 0 } })));
  const emps = Array.from({ length: 1500 }, (_, i) => ({ id: randomUUID(), entraObjectId: randomUUID(), userPrincipalName: `user${i}@example.test`, mail: `user${i}@example.test`, displayName: `Person ${String(i).padStart(4, "0")} Surname${i % 97}`, jobTitle: "Analyst" }));
  for (const c of chunks(emps, 1000)) await prisma.employee.createMany({ data: c });
  const role = (i: number) => (i < 40 ? "agent" : i < 46 ? "manager" : i < 48 ? "admin" : "employee");
  await prisma.userAccount.createMany({ data: emps.map((e, i) => ({ employeeId: e.id, role: role(i) as never })) });
  await prisma.assignmentGroupMember.createMany({ data: emps.slice(0, 40).map((e, i) => ({ groupId: groups[i % 8].id, employeeId: e.id })) });
  const agents = emps.slice(0, 40), requesters = emps.slice(48);

  const statuses = ["closed", "closed", "closed", "closed", "closed", "closed", "resolved", "new", "assigned", "in_progress", "on_hold", "cancelled"] as const;
  const tickets = Array.from({ length: N }, (_, i) => {
    const status = pick([...statuses]);
    const created = new Date(now - Math.random() * 365 * DAY);
    const req = pick(requesters), grp = Math.random() < 0.95 ? pick(groups) : null;
    const worked = status !== "new" && status !== "cancelled";
    const asg = worked && grp ? pick(agents) : null;
    const done = status === "closed" || status === "resolved";
    const resolvedAt = done ? new Date(created.getTime() + (0.2 + Math.random() * 4) * DAY) : null;
    return { id: randomUUID(), number: BigInt(i + 1), reference: formatReference("incident", i + 1), type: "incident" as const, status: status as never, holdReason: status === "on_hold" ? ("awaiting_requester" as const) : null, channel: "portal" as const,
      subject: `Issue ${i} ${pick(["printer", "vpn", "laptop", "email", "password", "wifi", "monitor"])} problem`, description: `Detailed description number ${i} for the synthetic ticket. `.repeat(3), impact: "medium" as const, urgency: "medium" as const, priority: pick(["p1", "p2", "p3", "p3", "p3", "p4"]) as never,
      requesterEmployeeId: req.id, createdByEmployeeId: req.id, requesterName: "Requester", assignmentGroupId: grp?.id ?? null, assigneeEmployeeId: asg?.id ?? null,
      responseDueAt: new Date(created.getTime() + 0.17 * DAY), resolveDueAt: new Date(created.getTime() + (1 + rnd(5)) * DAY), firstRespondedAt: worked ? new Date(created.getTime() + Math.random() * 0.3 * DAY) : null,
      resolvedAt, resolvedByEmployeeId: done && asg ? asg.id : null, closedAt: status === "closed" && resolvedAt ? new Date(resolvedAt.getTime() + 3 * DAY) : null, createdAt: created, updatedAt: created };
  });
  for (const c of chunks(tickets, 2500)) await prisma.ticket.createMany({ data: c });
  await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"Ticket"', 'number'), ${N + 1}, false)`);
  const msgs = Array.from({ length: N * 2 }, (_, i) => tickets[i % N]).map((t, i) => ({ ticketId: t.id, authorKind: (i % 2 ? "agent" : "employee") as never, authorEmployeeId: t.requesterEmployeeId, body: `Message ${i} body text`, createdAt: new Date(t.createdAt.getTime() + 3600_000) }));
  for (const c of chunks(msgs, 5000)) await prisma.ticketMessage.createMany({ data: c });
  const events = tickets.map((t) => ({ ticketId: t.id, type: "created", actorEmployeeId: t.requesterEmployeeId, createdAt: t.createdAt }));
  for (const c of chunks(events, 5000)) await prisma.ticketEvent.createMany({ data: c });
  const notes = Array.from({ length: 30_000 }, (_, i) => ({ recipientEmployeeId: requesters[i % 40].id, type: "ticket_created" as never, title: "t", body: "b", link: "/x", dedupeKey: `p${i}`, readAt: i % 3 ? new Date() : null }));
  for (const c of chunks(notes, 5000)) await prisma.notification.createMany({ data: c });
  await prisma.$executeRawUnsafe("ANALYZE");
  console.log("seeded", { tickets: N, groups: groups.length });
}
main().finally(() => prisma.$disconnect());
