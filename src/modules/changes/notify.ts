import type { PrismaClient } from "@prisma/client";
import { isGuid } from "@/modules/identity/claims";
import { enqueueJobs } from "@/modules/jobs/enqueue";
import type { ClaimedJob, HandlerRegistry } from "@/modules/jobs/runner";
import { loadPeople, type Person } from "@/modules/notifications/recipients";

// In-app notices and email jobs for change management. Same guarantees as ticket notifications: one notice per person per event and at most one
// email job, keyed by the event job so a retried dispatch adds nothing. Email itself is the existing notify.email job (it works from the stored notice).

const keyOf = (job: ClaimedJob) => job.dedupeKey ?? `job:${job.id}`;

async function deliver(db: PrismaClient, jobKey: string, people: Person[], make: (p: Person) => { type: string; title: string; body: string; link: string }): Promise<void> {
  if (people.length === 0) return;
  await db.$transaction(async (tx) => {
    await tx.notification.createMany({ data: people.map((p) => ({ recipientEmployeeId: p.employeeId, dedupeKey: `${jobKey}:${p.employeeId}`, ...make(p) })), skipDuplicates: true });
    await enqueueJobs(tx, people.filter((p) => p.email && p.emailOptIn).map((p) => ({ kind: "notify.email", dedupeKey: `email:${jobKey}:${p.employeeId}`, payload: { notificationKey: `${jobKey}:${p.employeeId}` } })));
  });
}

export function buildChangeHandlers(deps: { db: PrismaClient }): HandlerRegistry {
  const { db } = deps;
  const load = (id: unknown) => (isGuid(id) ? db.changeRequest.findUnique({ where: { id }, select: { id: true, reference: true, title: true, status: true, type: true, requestedById: true, ownerEmployeeId: true, archivedAt: true, requestedBy: { select: { displayName: true } } } }) : Promise.resolve(null));
  return {
    // The CAB members who still have a vote to cast are asked to decide.
    "notify.change_submitted": async (job) => {
      const c = await load((job.payload as { changeId?: unknown }).changeId);
      if (!c || c.archivedAt || c.status !== "submitted") return;
      const pending = await db.changeApproval.findMany({ where: { changeId: c.id, state: "pending" }, select: { approverEmployeeId: true } });
      const people = await loadPeople(db, pending.map((p) => p.approverEmployeeId));
      await deliver(db, keyOf(job), people, () => ({ type: "change_submitted", title: `Change ${c.reference} needs your vote`, body: `${c.requestedBy.displayName} submitted "${c.title.slice(0, 120)}" (${c.type}) for approval.`, link: `/desk/changes/${c.reference}` }));
    },
    // The requester and the owner hear the outcome of the vote.
    "notify.change_decided": async (job) => {
      const c = await load((job.payload as { changeId?: unknown }).changeId);
      if (!c || c.archivedAt || (c.status !== "approved" && c.status !== "rejected")) return;
      const people = await loadPeople(db, [c.requestedById, c.ownerEmployeeId]);
      const ok = c.status === "approved";
      await deliver(db, keyOf(job), people, () => ({ type: ok ? "change_approved" : "change_rejected", title: `Change ${c.reference} was ${ok ? "approved" : "rejected"}`, body: `"${c.title.slice(0, 120)}" was ${ok ? "approved" : "rejected"} by the CAB.`, link: `/desk/changes/${c.reference}` }));
    },
  };
}
