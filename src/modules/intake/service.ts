import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { writeAudit } from "@/modules/audit/auditWriter";
import { stageAttachment, type AttachmentDeps } from "@/modules/attachments/service";
import type { Actor } from "@/modules/identity/actor";
import { can } from "@/modules/identity/permissions";
import { isGuid } from "@/modules/identity/claims";
import { addMessage } from "@/modules/tickets/messages";
import { createTicket } from "@/modules/tickets/createTicket";
import { systemClock, type Clock } from "@/platform/clock";
import { AppError, ForbiddenError, NotFoundError } from "@/platform/errors";

const handled = () => new AppError(409, "ALREADY_HANDLED", "This message was already handled.");
import { dbRateLimiter } from "@/platform/rateLimit/dbRateLimit";
import type { InboundMessage, MailboxReader } from "./ports";
import { cleanSubject, extractReference, isAutomated, plainBody, stripQuotedReply } from "./text";

// Email intake (Release 2, 15.4). Mail sent to the support mailbox becomes a ticket, or a reply on the sender's own ticket. DEFAULTS, all [OPEN]:
//  - the sender is matched to an employee by e-mail address / UPN (never by display name); an unknown, ambiguous, disabled or ineligible sender is HELD for an
//    agent: nobody is created from an e-mail address, and the held text is kept only until an agent resolves or dismisses it;
//  - a reference such as INC0000042 in the subject makes it a reply, but ONLY if the sender is that ticket's requester or creator (otherwise it is held, so
//    nobody can write into someone else's ticket by guessing a number); a reply to a closed ticket starts a new ticket that mentions the old one;
//  - the same conversation (provider conversation id) as an earlier message of the same sender continues that ticket;
//  - machine mail (auto-replies, bounces, bulk, our own address) is ignored; each sender is limited to 20 messages an hour (counted, not queued);
//  - quoted history is cut from replies; attachments are checked by the normal attachment rules and any that fail are skipped and counted;
//  - every message is handled once (Internet-Message-Id), whatever happens, and is marked read in the mailbox; nothing is deleted or moved.

export const MAX_PER_RUN = 25;
export const PER_SENDER_PER_HOUR = 20;
export const RETENTION_DAYS = 90;

export interface IntakeDeps {
  db: PrismaClient;
  mailbox: MailboxReader;
  /** the support mailbox address, for loop protection */
  ownMailbox: string;
  /** undefined (or attachments switched off) = attachments on e-mails are ignored */
  attachments?: AttachmentDeps;
  clock?: Clock;
  approvals?: { enabled: boolean };
}

export type Outcome = "ticket_created" | "reply_added" | "held" | "ignored" | "duplicate";

const keyFor = (internetMessageId: string) => `email:${createHash("sha256").update(internetMessageId).digest("hex").slice(0, 40)}`;
const norm = (s: string) => s.trim().toLowerCase();

async function record(db: PrismaClient, m: InboundMessage, status: "processed" | "held" | "ignored", extra: { reason?: string; ticketId?: string; bodyText?: string } = {}) {
  await db.inboundEmail.create({
    data: {
      internetMessageId: m.internetMessageId, graphMessageId: m.graphId, conversationId: m.conversationId, fromAddress: norm(m.fromAddress).slice(0, 320), fromName: m.fromName?.slice(0, 200) ?? null,
      subject: cleanSubject(m.subject).slice(0, 300), receivedAt: m.receivedAt, status, reason: extra.reason ?? null, ticketId: extra.ticketId ?? null, bodyText: extra.bodyText ?? null,
    },
  });
}

/** Who the sender is, as an Actor limited to what they could do themselves (they are a requester here, whatever their role). */
async function senderOf(db: PrismaClient, address: string): Promise<{ actor: Actor } | { held: "unknown_sender" | "ambiguous_sender" | "sender_unavailable" }> {
  const a = norm(address);
  if (!a.includes("@")) return { held: "unknown_sender" };
  const people = await db.employee.findMany({
    where: { OR: [{ mail: { equals: a, mode: "insensitive" } }, { userPrincipalName: { equals: a, mode: "insensitive" } }] },
    select: { id: true, accountEnabled: true, isEligible: true, directoryDeletedAt: true, account: { select: { id: true, status: true, role: true } } },
  });
  if (people.length === 0) return { held: "unknown_sender" };
  if (people.length > 1) return { held: "ambiguous_sender" };
  const p = people[0];
  if (!p.accountEnabled || !p.isEligible || p.directoryDeletedAt || p.account?.status === "disabled") return { held: "sender_unavailable" };
  return { actor: { employeeId: p.id, userAccountId: p.account?.id ?? p.id, role: "employee", groupIds: [], triageGroupIds: [] } };
}

async function stageAll(deps: IntakeDeps, actor: Actor, m: InboundMessage): Promise<{ ids: string[]; skipped: number }> {
  if (!deps.attachments || !m.hasAttachments) return { ids: [], skipped: 0 };
  const files = await deps.mailbox.attachments(m.graphId, deps.attachments.maxBytes);
  const ids: string[] = [];
  let skipped = 0;
  for (const f of files.slice(0, 10)) {
    try { ids.push((await stageAttachment(deps.attachments, actor, { fileName: f.name, declaredType: f.contentType, bytes: f.bytes })).id); } catch { skipped++; }
  }
  return { ids, skipped: skipped + Math.max(0, files.length - 10) };
}

async function newTicket(deps: IntakeDeps, actor: Actor, m: InboundMessage, extra: { followUpOf?: string } = {}): Promise<string> {
  const { ids, skipped } = await stageAll(deps, actor, m);
  const body = plainBody(m.bodyText);
  const { ticket, replayed } = await createTicket({ db: deps.db, clock: deps.clock, approvals: deps.approvals }, actor, {
    type: "incident", subject: cleanSubject(m.subject), description: extra.followUpOf ? `Follow-up to ${extra.followUpOf} (that ticket is closed).\n\n${body}` : body,
    attachmentIds: ids, requester: { kind: "self" }, channel: "email", idempotencyKey: keyFor(m.internetMessageId),
  });
  if (!replayed) {
    await deps.db.ticketEvent.create({ data: { ticketId: ticket.id, type: "email_received", actorEmployeeId: actor.employeeId, data: { source: "email_intake", messageId: m.internetMessageId.slice(0, 200), skippedAttachments: skipped } } });
  }
  return ticket.id;
}

/** Handle one message and say what happened. Exceptions mean "try again later" (the message stays unread); every definite answer is recorded. */
export async function processMessage(deps: IntakeDeps, m: InboundMessage): Promise<Outcome> {
  const { db } = deps;
  if (await db.inboundEmail.findUnique({ where: { internetMessageId: m.internetMessageId }, select: { id: true } })) { await deps.mailbox.markRead(m.graphId); return "duplicate"; }

  const done = async (status: "processed" | "held" | "ignored", extra: Parameters<typeof record>[3], outcome: Outcome) => { await record(db, m, status, extra); await deps.mailbox.markRead(m.graphId); return outcome; };
  const hold = (reason: string) => done("held", { reason, bodyText: plainBody(m.bodyText) }, "held");

  if (isAutomated(m, deps.ownMailbox)) return done("ignored", { reason: "automated" }, "ignored");

  const who = await senderOf(db, m.fromAddress);
  if ("held" in who) return hold(who.held);
  const actor = who.actor;

  const limit = await dbRateLimiter(db).check({ key: `email.intake:${actor.employeeId}`, limit: PER_SENDER_PER_HOUR, windowSeconds: 3600 });
  if (!limit.allowed) return done("ignored", { reason: "rate_limited" }, "ignored");

  // 1. a reference in the subject, 2. the same conversation as an earlier message of this sender
  const ref = extractReference(m.subject);
  let ticket = ref ? await db.ticket.findFirst({ where: { reference: ref, archivedAt: null }, select: { id: true, reference: true, requesterEmployeeId: true, createdByEmployeeId: true } }) : null;
  if (ticket && ticket.requesterEmployeeId !== actor.employeeId && ticket.createdByEmployeeId !== actor.employeeId) return hold("reference_mismatch");
  if (!ticket && m.conversationId) {
    const prior = await db.inboundEmail.findFirst({ where: { conversationId: m.conversationId, status: "processed", ticketId: { not: null } }, orderBy: { createdAt: "desc" }, select: { ticketId: true } });
    if (prior?.ticketId) ticket = await db.ticket.findFirst({ where: { id: prior.ticketId, archivedAt: null, OR: [{ requesterEmployeeId: actor.employeeId }, { createdByEmployeeId: actor.employeeId }] }, select: { id: true, reference: true, requesterEmployeeId: true, createdByEmployeeId: true } });
  }

  if (ticket) {
    const { ids } = await stageAll(deps, actor, m);
    try {
      await addMessage({ db, clock: deps.clock }, actor, ticket.reference, { body: stripQuotedReply(m.bodyText), visibility: "public", attachmentIds: ids });
      return done("processed", { ticketId: ticket.id }, "reply_added");
    } catch (e) {
      if (!(e instanceof AppError) || e.status >= 500 || e.status === 429) throw e;
      // a closed or otherwise unreplyable ticket: the person still needs help, so it becomes a new ticket that points back
      const id = await newTicket(deps, actor, m, { followUpOf: ticket.reference });
      return done("processed", { ticketId: id, reason: "follow_up" }, "ticket_created");
    }
  }

  const id = await newTicket(deps, actor, m);
  return done("processed", { ticketId: id }, "ticket_created");
}

export interface IntakeRun { seen: number; ticketsCreated: number; repliesAdded: number; held: number; ignored: number; duplicates: number; failed: number }

/** One poll: read up to 25 unread messages and handle each. One bad message never stops the others; a transient failure leaves it unread for the next poll. */
export async function runIntake(deps: IntakeDeps): Promise<IntakeRun> {
  const run: IntakeRun = { seen: 0, ticketsCreated: 0, repliesAdded: 0, held: 0, ignored: 0, duplicates: 0, failed: 0 };
  const messages = await deps.mailbox.listUnread(MAX_PER_RUN);
  for (const m of messages) {
    run.seen++;
    try {
      const o = await processMessage(deps, m);
      if (o === "ticket_created") run.ticketsCreated++; else if (o === "reply_added") run.repliesAdded++; else if (o === "held") run.held++; else if (o === "ignored") run.ignored++; else run.duplicates++;
    } catch {
      run.failed++; // the message stays unread and is tried again on the next poll...
      // ...but not forever: after 5 tries in a day it is recorded as failed and marked read, so one poison message cannot block the others.
      const again = await dbRateLimiter(deps.db).check({ key: `email.intake.retry:${keyFor(m.internetMessageId)}`, limit: 5, windowSeconds: 86_400 }).catch(() => ({ allowed: true }));
      if (!again.allowed) {
        await record(deps.db, m, "ignored", { reason: "gave_up_after_errors" }).catch(() => undefined);
        await deps.mailbox.markRead(m.graphId).catch(() => undefined);
      }
    }
  }
  const cutoff = new Date((deps.clock ?? systemClock).now().getTime() - RETENTION_DAYS * 86_400_000);
  await deps.db.inboundEmail.deleteMany({ where: { status: { in: ["processed", "ignored", "failed"] }, createdAt: { lt: cutoff } } });
  return run;
}

// ---------- held mail: what the agents see and do ----------

export const ResolveHeld = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), requesterEmployeeId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("dismiss") }).strict(),
]);

function assisted(actor: Actor) { if (!can(actor.role, "ticket.create.assisted")) throw new ForbiddenError(); }

export interface HeldDTO { id: string; fromAddress: string; fromName: string | null; subject: string; receivedAt: string; reason: string; text: string }

export async function listHeld(db: Pick<PrismaClient, "inboundEmail">, actor: Actor): Promise<HeldDTO[]> {
  assisted(actor);
  const rows = await db.inboundEmail.findMany({ where: { status: "held" }, orderBy: { receivedAt: "asc" }, take: 100 });
  return rows.map((r) => ({ id: r.id, fromAddress: r.fromAddress, fromName: r.fromName, subject: r.subject, receivedAt: r.receivedAt.toISOString(), reason: r.reason ?? "held", text: (r.bodyText ?? "").slice(0, 5000) }));
}

export async function countHeld(db: Pick<PrismaClient, "inboundEmail">): Promise<number> {
  return db.inboundEmail.count({ where: { status: "held" } });
}

/** An agent turns a held message into a ticket for an employee they choose, or dismisses it. Either way the stored text is erased. */
export async function resolveHeld(deps: Pick<IntakeDeps, "db" | "mailbox" | "attachments" | "clock" | "approvals">, actor: Actor, id: string, input: z.infer<typeof ResolveHeld>, requestId?: string): Promise<{ id: string; status: string; ticketReference?: string }> {
  assisted(actor);
  if (!isGuid(id)) throw new NotFoundError();
  const row = await deps.db.inboundEmail.findUnique({ where: { id } });
  if (!row) throw new NotFoundError();
  if (row.status !== "held") throw handled();
  const claim = (data: { status: "processed" | "ignored"; ticketId?: string; reason?: string }) =>
    deps.db.inboundEmail.updateMany({ where: { id, status: "held" }, data: { ...data, bodyText: null, resolvedAt: new Date(), resolvedByEmployeeId: actor.employeeId } });

  if (input.action === "dismiss") {
    if ((await claim({ status: "ignored", reason: "dismissed" })).count !== 1) throw handled();
    await writeAudit(deps.db, { action: "intake.dismiss", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "inbound_email", entityId: id, requestId, changes: { reason: [row.reason, "dismissed"] } });
    return { id, status: "ignored" };
  }

  // the agent files it for the chosen employee: the normal assisted creation rules apply (eligible requester, etc.)
  let ids: string[] = [];
  if (deps.attachments && deps.mailbox) {
    const stub: InboundMessage = { graphId: row.graphMessageId, internetMessageId: row.internetMessageId, conversationId: row.conversationId, subject: row.subject, fromAddress: row.fromAddress, fromName: row.fromName, receivedAt: row.receivedAt, bodyText: row.bodyText ?? "", headers: {}, hasAttachments: true };
    ids = (await stageAll({ db: deps.db, mailbox: deps.mailbox, ownMailbox: "", attachments: deps.attachments }, actor, stub).catch(() => ({ ids: [] as string[] }))).ids;
  }
  const { ticket } = await createTicket({ db: deps.db, clock: deps.clock, approvals: deps.approvals }, actor, {
    type: "incident", subject: cleanSubject(row.subject), description: `${plainBody(row.bodyText ?? "")}\n\n(Received by email from ${row.fromAddress}.)`, attachmentIds: ids,
    requester: { kind: "employee", employeeId: input.requesterEmployeeId }, channel: "email", idempotencyKey: keyFor(row.internetMessageId), requestId,
  });
  if ((await claim({ status: "processed", ticketId: ticket.id, reason: "resolved_by_agent" })).count !== 1) throw handled();
  await deps.db.ticketEvent.create({ data: { ticketId: ticket.id, type: "email_received", actorEmployeeId: actor.employeeId, data: { source: "email_intake", resolvedByAgent: true, messageId: row.internetMessageId.slice(0, 200) } } });
  await writeAudit(deps.db, { action: "intake.create", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "inbound_email", entityId: id, ticketId: ticket.id, requestId, changes: { reason: [row.reason, "resolved_by_agent"] } });
  return { id, status: "processed", ticketReference: ticket.reference };
}
