import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/modules/identity/actor";
import { DatabaseStorage } from "@/modules/attachments/providers/databaseStorage";
import { linkStagedAttachments, readAttachment, softDeleteAttachment, stageAttachment, type AttachmentDeps } from "@/modules/attachments/service";
import { listNotifications, markRead } from "@/modules/notifications/inbox";
import { archiveTicket } from "@/modules/tickets/archive";
import { assignTicket } from "@/modules/tickets/assign";
import { changeStatus } from "@/modules/tickets/changeStatus";
import { getTicketDetail } from "@/modules/tickets/detail";
import { listTickets } from "@/modules/tickets/list";
import { addMessage } from "@/modules/tickets/messages";
import { updateTicket } from "@/modules/tickets/updateTicket";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { PNG } from "../support/files";
import { world } from "../support/world";

// IDOR suite: somebody else's ticket, attachment or notification is reached by guessing its identifier. Every attempt must look exactly like
// "does not exist" (404, same message), must change nothing, and the legitimate people must still get through (positive controls).

const prisma = testPrisma();
const W = world(prisma);
const storage = new DatabaseStorage(prisma);
const deps = (): AttachmentDeps => ({ db: prisma, storage, keyEnv: "local", maxBytes: 4 * 1024 * 1024 });
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });

async function scene() {
  const g1 = await W.group("Desk");
  const g2 = await W.group("Network");
  const owner = await W.actor("employee");
  const ticket = await W.ticket({ requester: owner, group: g1.id });
  const strangers: [string, Actor][] = [
    ["another employee", await W.actor("employee")],
    ["a submitter", await W.actor("submitter")],
    ["an agent of another group", await W.actor("agent", [g2])],
  ];
  const allowed: [string, Actor][] = [["the requester", owner], ["an agent of the group", await W.actor("agent", [g1])], ["a manager", await W.actor("manager")]];
  return { g1, g2, owner, ticket, strangers, allowed };
}
const fail = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { status?: number; code?: string; message: string }; } throw new Error("expected a rejection"); };

describe("tickets", () => {
  it("strangers get null/404 from every operation, indistinguishable from a reference that does not exist, and nothing changes", async () => {
    const s = await scene();
    const ghost = "INC9999999";
    const ops = (a: Actor, ref: string) => ({
      status: () => changeStatus({ db: prisma }, a, ref, { version: 0, to: "in_progress" }),
      message: () => addMessage({ db: prisma }, a, ref, { body: "hi", visibility: "public", attachmentIds: [] }),
      assign: () => assignTicket({ db: prisma }, a, ref, { version: 0, assigneeEmployeeId: "me" }),
      patch: () => updateTicket({ db: prisma }, a, ref, { version: 0, priority: "p1" }),
      archive: () => archiveTicket({ db: prisma }, a, ref, { version: 0 }),
    });
    for (const [who, a] of s.strangers) {
      expect(await getTicketDetail(prisma, a, s.ticket.reference), `${who} detail`).toBeNull();
      for (const [name, run] of Object.entries(ops(a, s.ticket.reference))) {
        const real = await fail(run());
        const none = await fail(ops(a, ghost)[name as keyof ReturnType<typeof ops>]());
        expect(real.status, `${who} ${name}`).toBe(404);
        expect([real.status, real.code, real.message], `${who} ${name} must look like a missing ticket`).toEqual([none.status, none.code, none.message]);
      }
    }
    const after = await prisma.ticket.findUniqueOrThrow({ where: { id: s.ticket.id } });
    expect(after).toMatchObject({ version: 0, status: "new", assigneeEmployeeId: null, archivedAt: null, priority: s.ticket.priority });
    expect(await prisma.ticketMessage.count({ where: { ticketId: s.ticket.id } })).toBe(0);
    expect(await prisma.ticketEvent.count({ where: { ticketId: s.ticket.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { ticketId: s.ticket.id } })).toBe(0);
  });

  it("the people who should see it can (positive control)", async () => {
    const s = await scene();
    for (const [who, a] of s.allowed) expect((await getTicketDetail(prisma, a, s.ticket.reference))?.reference, who).toBe(s.ticket.reference);
  });

  it("lists never include somebody else's tickets, whatever the filters, search or page size", async () => {
    const s = await scene();
    for (const [who, a] of s.strangers) {
      for (const view of ["mine", "all", "groups", "assigned", "unassigned"] as const) {
        const r = await listTickets(prisma, a, { view, page: 1, pageSize: 100, sortBy: "createdAt", sortDir: "desc", q: s.ticket.reference.slice(0, 5) }).catch((e) => ({ data: [], status: e.status }));
        expect(r.data.map((t) => (t as { reference: string }).reference), `${who} ${view}`).not.toContain(s.ticket.reference);
      }
    }
  });

  it("a requester cannot reach another requester's ticket by trying references in sequence", async () => {
    const s = await scene();
    const other = await W.actor("employee");
    const theirs = await Promise.all(Array.from({ length: 5 }, () => W.ticket({ requester: other, group: s.g1.id })));
    let seen = 0;
    for (const t of [...theirs, s.ticket]) if (await getTicketDetail(prisma, s.owner, t.reference)) seen++;
    expect(seen).toBe(1); // only their own
  });

  it("an archived ticket is unreachable even by its requester and by managers", async () => {
    const s = await scene();
    await prisma.ticket.update({ where: { id: s.ticket.id }, data: { archivedAt: new Date() } });
    for (const [who, a] of s.allowed) expect(await getTicketDetail(prisma, a, s.ticket.reference), who).toBeNull();
  });
});

describe("attachments", () => {
  async function files(s: Awaited<ReturnType<typeof scene>>) {
    const up = (a: Actor) => stageAttachment(deps(), a, { fileName: "shot.png", declaredType: "image/png", bytes: PNG });
    const linkedPublic = await up(s.owner);
    const staged = await up(s.owner);
    const agent = await W.actor("agent", [s.g1]);
    const internalFile = await up(agent);
    const msg = await prisma.ticketMessage.create({ data: { ticketId: s.ticket.id, authorKind: "agent", authorEmployeeId: agent.employeeId, visibility: "internal", body: "n" } });
    await prisma.$transaction(async (tx) => {
      await linkStagedAttachments(tx, { actorEmployeeId: s.owner.employeeId, ids: [linkedPublic.id], ticketId: s.ticket.id, now: new Date() });
      await linkStagedAttachments(tx, { actorEmployeeId: agent.employeeId, ids: [internalFile.id], ticketId: s.ticket.id, messageId: msg.id, now: new Date() });
    });
    return { linkedPublic: linkedPublic.id, staged: staged.id, internalFile: internalFile.id, agent };
  }

  it("strangers cannot download or delete a linked or staged file, and the answer is the same as for an unknown id", async () => {
    const s = await scene();
    const f = await files(s);
    const unknown = await fail(readAttachment(deps(), s.owner, randomUUID()));
    for (const [who, a] of s.strangers) for (const id of [f.linkedPublic, f.staged, f.internalFile]) {
      const read = await fail(readAttachment(deps(), a, id));
      expect([read.status, read.code, read.message], `${who} read`).toEqual([unknown.status, unknown.code, unknown.message]);
      expect((await fail(softDeleteAttachment(deps(), a, id))).status, `${who} delete`).toBe(404);
    }
    expect(await prisma.attachment.count({ where: { status: "deleted" } })).toBe(0);
  });

  it("the requester sees public and own staged files, never the internal note's file; another requester sees none of them", async () => {
    const s = await scene();
    const f = await files(s);
    expect((await readAttachment(deps(), s.owner, f.linkedPublic)).fileName).toBe("shot.png");
    expect((await readAttachment(deps(), s.owner, f.staged)).fileName).toBe("shot.png");
    expect((await fail(readAttachment(deps(), s.owner, f.internalFile))).status).toBe(404);
    expect((await readAttachment(deps(), f.agent, f.internalFile)).fileName).toBe("shot.png");
    const other = await W.actor("employee");
    for (const id of [f.linkedPublic, f.staged, f.internalFile]) expect((await fail(readAttachment(deps(), other, id))).status).toBe(404);
  });

  it("a requester cannot delete a file on a ticket, and cannot attach someone else's staged file to their own message", async () => {
    const s = await scene();
    const f = await files(s);
    expect((await fail(softDeleteAttachment(deps(), s.owner, f.linkedPublic))).status).toBe(404);
    const thief = await W.actor("employee");
    const mine = await W.ticket({ requester: thief });
    const err = await fail(addMessage({ db: prisma }, thief, mine.reference, { body: "look", visibility: "public", attachmentIds: [f.staged] }));
    expect(err.code).toBe("ATTACHMENT_INVALID");
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: f.staged } })).status).toBe("staged");
  });

  it("malformed ids are a 404, not a database error", async () => {
    const s = await scene();
    for (const id of ["1", "../../etc/passwd", "'; DROP TABLE \"Attachment\"; --", "00000000-0000-0000-0000-00000000000g", " ", "x".repeat(500)])
      expect((await fail(readAttachment(deps(), s.owner, id))).status, id).toBe(404);
  });
});

describe("notifications", () => {
  it("another person's notifications are never listed and cannot be marked read by guessing their ids", async () => {
    const a = await W.actor("employee");
    const b = await W.actor("employee");
    const n = await prisma.notification.create({ data: { recipientEmployeeId: b.employeeId, type: "ticket.created", title: "t", body: "b", link: "/x", dedupeKey: "k1" } });
    expect((await listNotifications(prisma, a, { limit: 50, unreadOnly: false })).data).toHaveLength(0);
    expect(await markRead(prisma, a, { ids: [n.id] })).toEqual({ updated: 0 });
    expect(await markRead(prisma, a, { all: true })).toEqual({ updated: 0 });
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
    expect(await markRead(prisma, b, { ids: [n.id] })).toEqual({ updated: 1 });
  });
});
