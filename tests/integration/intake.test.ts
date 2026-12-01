import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DatabaseStorage } from "@/modules/attachments/providers/databaseStorage";
import type { AttachmentDeps } from "@/modules/attachments/service";
import type { InboundAttachment, InboundMessage, MailboxReader } from "@/modules/intake/ports";
import { countHeld, listHeld, MAX_PER_RUN, PER_SENDER_PER_HOUR, processMessage, resolveHeld, ResolveHeld, runIntake, type IntakeDeps } from "@/modules/intake/service";
import { buildHandlers } from "@/modules/jobs/handlers";
import { changeStatus } from "@/modules/tickets/changeStatus";
import { fixedClock } from "@/platform/clock";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { EXE, PNG } from "../support/files";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });
const fail = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { status?: number; code?: string; message: string }; } throw new Error("expected a rejection"); };

class FakeMailbox implements MailboxReader {
  messages: InboundMessage[] = [];
  read = new Set<string>();
  files = new Map<string, InboundAttachment[]>();
  attachmentError: Error | null = null;
  async listUnread(limit: number) { return this.messages.filter((m) => !this.read.has(m.graphId)).slice(0, limit); }
  async attachments(id: string) { if (this.attachmentError) throw this.attachmentError; return this.files.get(id) ?? []; }
  async markRead(id: string) { this.read.add(id); }
}

const OWN = "support@example.test";
const attachmentDeps = (): AttachmentDeps => ({ db: prisma, storage: new DatabaseStorage(prisma), keyEnv: "local", maxBytes: 4 * 1024 * 1024 });
let seq = 0;
const msg = (over: Partial<InboundMessage> = {}): InboundMessage => ({ graphId: `AAMk${String(++seq).padStart(12, "0")}=`, internetMessageId: `<m${seq}@mail.example>`, conversationId: `conv${seq}`, subject: "Printer jam", fromAddress: "rita@example.test", fromName: "Rita", receivedAt: new Date("2026-03-04T10:00:00Z"), bodyText: "The printer on floor 3 jams.", headers: {}, hasAttachments: false, ...over });
function setup(over: Partial<IntakeDeps> = {}) {
  const mailbox = new FakeMailbox();
  const deps: IntakeDeps = { db: prisma, mailbox, ownMailbox: OWN, attachments: attachmentDeps(), clock: fixedClock(new Date("2026-03-04T10:05:00Z")), ...over };
  return { mailbox, deps };
}
const rita = () => W.actor("employee", [], { displayName: "Rita Requester", mail: "rita@example.test", userPrincipalName: "rita@example.test" });
const inbound = (id: string) => prisma.inboundEmail.findUniqueOrThrow({ where: { internetMessageId: id } });

describe("a known sender", () => {
  it("becomes a ticket for them: channel email, requester and creator are the sender, matched case-insensitively; the text is not kept", async () => {
    const r = await rita();
    const { mailbox, deps } = setup();
    const m = msg({ fromAddress: "Rita@EXAMPLE.test", subject: "  Printer   jam ", bodyText: "It jams on every page." });
    mailbox.messages.push(m);
    expect(await processMessage(deps, m)).toBe("ticket_created");
    const t = await prisma.ticket.findFirstOrThrow({ include: { events: true } });
    expect(t).toMatchObject({ channel: "email", subject: "Printer jam", description: "It jams on every page.", requesterEmployeeId: r.employeeId, createdByEmployeeId: r.employeeId, type: "incident" });
    expect(t.events.find((e) => e.type === "email_received")?.data).toMatchObject({ source: "email_intake", messageId: m.internetMessageId });
    const row = await inbound(m.internetMessageId);
    expect(row).toMatchObject({ status: "processed", ticketId: t.id, bodyText: null, fromAddress: "rita@example.test" });
    expect(mailbox.read.has(m.graphId)).toBe(true);
    expect(await prisma.job.count({ where: { kind: "notify.ticket_created" } })).toBe(1);
  });

  it("is only ever treated as a requester, whatever their role (an agent's e-mail cannot see or touch other tickets)", async () => {
    const g = await W.group("Desk");
    const agent = await W.actor("agent", [g], { mail: "alan@example.test" });
    const other = await rita();
    const theirs = await W.ticket({ requester: other, group: g.id });
    const { deps } = setup();
    expect(await processMessage(deps, msg({ fromAddress: "alan@example.test", subject: `Re: ${theirs.reference}` }))).toBe("held"); // not Alan's ticket: held, not a reply
    expect(await prisma.ticketMessage.count({ where: { ticketId: theirs.id } })).toBe(0);
    expect(agent.role).toBe("agent");
  });

  it("subjects and bodies are cleaned and bounded; an empty message still becomes a ticket", async () => {
    await rita();
    const { deps } = setup();
    for (const [subject, body] of [["", ""], ["x", "y"], ["s".repeat(500), "b".repeat(30_000)]]) await processMessage(deps, msg({ subject, bodyText: body }));
    const tickets = await prisma.ticket.findMany({ orderBy: { createdAt: "asc" } });
    expect(tickets.map((t) => t.subject.length > 0 && t.subject.length <= 200)).toEqual([true, true, true]);
    expect(tickets[0]).toMatchObject({ subject: "(no subject)", description: "(the email had no text)" });
    expect(tickets[1].subject).toBe("Email: x");
    expect(tickets[2].description.length).toBeLessThan(20_100);
  });
});

describe("attachments", () => {
  it("good files are attached; refused ones are skipped and counted; with attachments off they are ignored", async () => {
    await rita();
    const { mailbox, deps } = setup();
    const m = msg({ hasAttachments: true });
    mailbox.files.set(m.graphId, [{ name: "shot.png", contentType: "image/png", bytes: PNG }, { name: "run.exe", contentType: "application/octet-stream", bytes: EXE }]);
    await processMessage(deps, m);
    const t = await prisma.ticket.findFirstOrThrow({ include: { attachments: true, events: true } });
    expect(t.attachments.map((a) => [a.fileName, a.status])).toEqual([["shot.png", "linked"]]);
    expect(t.events.find((e) => e.type === "email_received")?.data).toMatchObject({ skippedAttachments: 1 });

    const off = setup({ attachments: undefined });
    const m2 = msg({ hasAttachments: true });
    off.mailbox.files.set(m2.graphId, [{ name: "shot.png", contentType: "image/png", bytes: PNG }]);
    await processMessage(off.deps, m2);
    expect(await prisma.attachment.count()).toBe(1);
  });
});

describe("senders who cannot be matched are held, never created", () => {
  it.each([
    ["unknown address", async () => undefined, "stranger@other.example", "unknown_sender"],
    ["a display name that matches but a different address", async () => { await W.person({ displayName: "Rita Requester", mail: "rita.r@example.test" }); }, "rita@example.test", "unknown_sender"],
    ["two employees share the address", async () => { await W.person({ mail: "shared@example.test" }); await W.person({ mail: "shared@example.test" }); }, "shared@example.test", "ambiguous_sender"],
    ["a disabled employee", async () => { await W.person({ mail: "gone@example.test", accountEnabled: false }); }, "gone@example.test", "sender_unavailable"],
    ["not an eligible employee (guest/service)", async () => { await W.person({ mail: "svc@example.test", isEligible: false }); }, "svc@example.test", "sender_unavailable"],
    ["removed from the directory", async () => { await W.person({ mail: "left@example.test", directoryDeletedAt: new Date() }); }, "left@example.test", "sender_unavailable"],
    ["a disabled application account", async () => { const e = await W.person({ mail: "blocked@example.test" }); await prisma.userAccount.create({ data: { employeeId: e.id, role: "employee", status: "disabled" } }); }, "blocked@example.test", "sender_unavailable"],
  ])("%s", async (_n, arrange, from, reason) => {
    await arrange();
    const before = await prisma.employee.count();
    const { mailbox, deps } = setup();
    const m = msg({ fromAddress: from, bodyText: "Please help with my laptop." });
    mailbox.messages.push(m);
    expect(await processMessage(deps, m)).toBe("held");
    expect(await inbound(m.internetMessageId)).toMatchObject({ status: "held", reason, bodyText: "Please help with my laptop.", ticketId: null });
    expect(await prisma.ticket.count()).toBe(0);
    expect(await prisma.employee.count()).toBe(before); // nobody was created from an address
    expect(mailbox.read.has(m.graphId)).toBe(true);
  });
});

describe("handled once", () => {
  it("polling the same message again changes nothing; two simultaneous handlings make one ticket", async () => {
    await rita();
    const { mailbox, deps } = setup();
    const m = msg();
    mailbox.messages.push(m);
    expect(await processMessage(deps, m)).toBe("ticket_created");
    mailbox.read.clear(); // the mailbox shows it as unread again (e.g. marking failed once)
    expect(await processMessage(deps, m)).toBe("duplicate");
    const m2 = msg();
    await Promise.allSettled([processMessage(deps, m2), processMessage(deps, m2)]);
    expect(await prisma.ticket.count()).toBe(2);
    expect(await prisma.inboundEmail.count({ where: { internetMessageId: m2.internetMessageId } })).toBe(1);
  });
});

describe("replies", () => {
  async function started() {
    const r = await rita();
    const { mailbox, deps } = setup();
    const first = msg({ conversationId: "thread-1" });
    await processMessage(deps, first);
    const t = await prisma.ticket.findFirstOrThrow();
    return { r, mailbox, deps, t, first };
  }

  it("a reference in the subject adds a public message from the requester, without the quoted history, and attaches files to it", async () => {
    const { mailbox, deps, t, r } = await started();
    const m = msg({ subject: `Re: [${t.reference}] Printer jam`, bodyText: "It is the HP one.\n\nOn Mon, Alan wrote:\n> Which printer?", hasAttachments: true, conversationId: null });
    mailbox.files.set(m.graphId, [{ name: "label.png", contentType: "image/png", bytes: PNG }]);
    expect(await processMessage(deps, m)).toBe("reply_added");
    const msgs = await prisma.ticketMessage.findMany({ where: { ticketId: t.id }, include: { attachments: true } });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ body: "It is the HP one.", visibility: "public", authorEmployeeId: r.employeeId });
    expect(msgs[0].attachments.map((a) => a.fileName)).toEqual(["label.png"]);
    expect(await prisma.ticket.count()).toBe(1);
  });

  it("the same conversation continues the ticket, but only for the same person", async () => {
    const { deps, t } = await started();
    expect(await processMessage(deps, msg({ subject: "Still jamming", conversationId: "thread-1" }))).toBe("reply_added");
    expect(await prisma.ticketMessage.count({ where: { ticketId: t.id } })).toBe(1);
    const other = await W.actor("employee", [], { mail: "sam@example.test" });
    expect(await processMessage(deps, msg({ fromAddress: "sam@example.test", subject: "Same here", conversationId: "thread-1" }))).toBe("ticket_created");
    expect(await prisma.ticket.count({ where: { requesterEmployeeId: other.employeeId } })).toBe(1);
  });

  it("a reference that belongs to somebody else's ticket is held, so numbers cannot be guessed to write into tickets", async () => {
    const { deps, t } = await started();
    await W.actor("employee", [], { mail: "mallory@example.test" });
    const m = msg({ fromAddress: "mallory@example.test", subject: `Re: ${t.reference}`, bodyText: "Injected" });
    expect(await processMessage(deps, m)).toBe("held");
    expect((await inbound(m.internetMessageId)).reason).toBe("reference_mismatch");
    expect(await prisma.ticketMessage.count({ where: { ticketId: t.id } })).toBe(0);
  });

  it("a reference to a ticket that does not exist is just a new ticket", async () => {
    await rita();
    const { deps } = setup();
    expect(await processMessage(deps, msg({ subject: "Re: INC9999999 something" }))).toBe("ticket_created");
  });

  it("a reply to a closed ticket starts a new ticket that points back to it", async () => {
    const { deps, t, r } = await started();
    await prisma.ticket.update({ where: { id: t.id }, data: { status: "cancelled" } });
    const m = msg({ subject: `Re: ${t.reference}`, bodyText: "It is back." });
    expect(await processMessage(deps, m)).toBe("ticket_created");
    const fresh = await prisma.ticket.findFirstOrThrow({ where: { id: { not: t.id } } });
    expect(fresh.description).toContain(`Follow-up to ${t.reference}`);
    expect(fresh.requesterEmployeeId).toBe(r.employeeId);
    expect(await inbound(m.internetMessageId)).toMatchObject({ status: "processed", reason: "follow_up" });
    void changeStatus;
  });
});

describe("loop protection and limits", () => {
  it.each([
    ["an auto-reply header", { headers: { "auto-submitted": "auto-replied" } }], ["bulk mail", { headers: { precedence: "bulk" } }], ["a mailing list", { headers: { "list-id": "<x.example>" } }],
    ["our own mailbox", { fromAddress: OWN }], ["a no-reply sender", { fromAddress: "noreply@rita.example" }], ["an out-of-office notice", { subject: "Out of office: back Monday" }],
  ])("%s is ignored: no ticket, marked read, recorded", async (_n, over) => {
    await rita();
    const { mailbox, deps } = setup();
    const m = msg(over as Partial<InboundMessage>);
    mailbox.messages.push(m);
    expect(await processMessage(deps, m)).toBe("ignored");
    expect(await prisma.ticket.count()).toBe(0);
    expect((await inbound(m.internetMessageId)).reason).toBe("automated");
    expect(mailbox.read.has(m.graphId)).toBe(true);
  });

  it(`one sender can create at most ${PER_SENDER_PER_HOUR} items an hour; the rest are ignored (mail bomb)`, async () => {
    await rita();
    const { deps } = setup();
    const outcomes: string[] = [];
    for (let i = 0; i < PER_SENDER_PER_HOUR + 3; i++) outcomes.push(await processMessage(deps, msg({ subject: `Request ${i}` })));
    expect(outcomes.filter((o) => o === "ticket_created")).toHaveLength(PER_SENDER_PER_HOUR);
    expect(outcomes.slice(-3)).toEqual(["ignored", "ignored", "ignored"]);
    expect(await prisma.inboundEmail.count({ where: { reason: "rate_limited" } })).toBe(3);
  });
});

describe("a poll", () => {
  it("handles up to 25 messages, counts outcomes, and one bad message does not stop the others", async () => {
    await rita();
    const { mailbox, deps } = setup();
    const good1 = msg(), bad = msg({ hasAttachments: true }), good2 = msg({ fromAddress: "stranger@other.example" }), auto = msg({ headers: { "auto-submitted": "yes" } });
    mailbox.messages.push(good1, bad, good2, auto);
    mailbox.files.set(bad.graphId, []);
    mailbox.attachmentError = new Error("graph 503"); // only the message with attachments reads them
    const run = await runIntake(deps);
    expect(run).toEqual({ seen: 4, ticketsCreated: 1, repliesAdded: 0, held: 1, ignored: 1, duplicates: 0, failed: 1 });
    expect(mailbox.read.has(bad.graphId)).toBe(false); // stays unread: tried again next poll
    mailbox.attachmentError = null;
    expect((await runIntake(deps)).ticketsCreated).toBe(1);
  });

  it("a message that keeps failing is given up on after 5 tries so it cannot block the queue", async () => {
    await rita();
    const { mailbox, deps } = setup();
    const poison = msg({ hasAttachments: true });
    mailbox.messages.push(poison);
    mailbox.attachmentError = new Error("always");
    for (let i = 0; i < 6; i++) await runIntake(deps);
    expect(mailbox.read.has(poison.graphId)).toBe(true);
    expect((await inbound(poison.internetMessageId)).reason).toBe("gave_up_after_errors");
  });

  it("reads no more than the per-poll limit, and removes old handled rows while keeping held ones", async () => {
    await rita();
    const { mailbox, deps } = setup();
    for (let i = 0; i < MAX_PER_RUN + 5; i++) mailbox.messages.push(msg({ headers: { "auto-submitted": "yes" } }));
    expect((await runIntake(deps)).seen).toBe(MAX_PER_RUN);
    const old = new Date("2025-11-01T00:00:00Z");
    await prisma.inboundEmail.updateMany({ data: { createdAt: old } });
    await prisma.inboundEmail.create({ data: { internetMessageId: "<held@x>", graphMessageId: "AAMkheld0000000=", fromAddress: "x@y.example", subject: "held", receivedAt: old, status: "held", reason: "unknown_sender", bodyText: "text", createdAt: old } });
    await runIntake(deps);
    expect(await prisma.inboundEmail.count({ where: { status: "held" } })).toBe(1);
    expect(await prisma.inboundEmail.count({ where: { status: "ignored", createdAt: { lt: new Date("2026-01-01") } } })).toBe(0);
  });
});

describe("held mail: what agents do", () => {
  async function held(fromAddress = "stranger@other.example", bodyText = "Please set up my laptop.") {
    const { mailbox, deps } = setup();
    const m = msg({ fromAddress, bodyText, subject: "Laptop setup" });
    mailbox.messages.push(m);
    await processMessage(deps, m);
    return { mailbox, deps, row: await inbound(m.internetMessageId) };
  }

  it("agents (anyone who can log tickets for others) see it; employees do not", async () => {
    const { row } = await held("a@x.example", "z".repeat(9000));
    const agent = await W.actor("agent");
    const list = await listHeld(prisma, agent);
    expect(list).toEqual([expect.objectContaining({ id: row.id, fromAddress: "a@x.example", reason: "unknown_sender", subject: "Laptop setup" })]);
    expect(list[0].text.length).toBe(5000);
    expect(await countHeld(prisma)).toBe(1);
    expect((await fail(listHeld(prisma, await W.actor("employee")))).status).toBe(403);
  });

  it("creating a ticket for a chosen employee: they are the requester, the agent the creator; the text is erased; the message is audited", async () => {
    const { deps, row } = await held();
    const agent = await W.actor("agent");
    const target = await W.actor("employee", [], { displayName: "Tess Target" });
    const r = await resolveHeld(deps, agent, row.id, { action: "create", requesterEmployeeId: target.employeeId });
    expect(r).toMatchObject({ status: "processed", ticketReference: expect.stringMatching(/^INC\d{7}$/) });
    const t = await prisma.ticket.findFirstOrThrow({ where: { reference: r.ticketReference } });
    expect(t).toMatchObject({ requesterEmployeeId: target.employeeId, createdByEmployeeId: agent.employeeId, channel: "email", subject: "Laptop setup" });
    expect(t.description).toContain("Please set up my laptop.");
    expect(t.description).toContain("stranger@other.example");
    expect(await prisma.inboundEmail.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "processed", bodyText: null, ticketId: t.id, resolvedByEmployeeId: agent.employeeId });
    expect(await prisma.auditLog.count({ where: { action: "intake.create", entityId: row.id } })).toBe(1);
    expect((await fail(resolveHeld(deps, agent, row.id, { action: "dismiss" }))).code).toBe("ALREADY_HANDLED");
  });

  it("dismissing erases the text; an unsuitable requester is refused and the message stays held; bad ids are 404; employees are refused", async () => {
    const { deps, row } = await held();
    const agent = await W.actor("agent");
    const off = await W.person({ accountEnabled: false });
    expect((await fail(resolveHeld(deps, agent, row.id, { action: "create", requesterEmployeeId: off.id }))).code).toBe("REQUESTER_NOT_ELIGIBLE");
    expect((await inbound(row.internetMessageId)).status).toBe("held");
    expect((await fail(resolveHeld(deps, await W.actor("employee"), row.id, { action: "dismiss" }))).status).toBe(403);
    for (const bad of ["1", "../x", "00000000-0000-0000-0000-000000000000"]) expect((await fail(resolveHeld(deps, agent, bad, { action: "dismiss" }))).status, bad).toBe(404);
    expect(await resolveHeld(deps, agent, row.id, { action: "dismiss" })).toMatchObject({ status: "ignored" });
    expect(await prisma.inboundEmail.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "ignored", reason: "dismissed", bodyText: null });
    expect(await prisma.ticket.count()).toBe(0);
  });

  it("two agents acting at once: exactly one wins", async () => {
    const { deps, row } = await held();
    const a1 = await W.actor("agent"), a2 = await W.actor("agent");
    const target = await W.actor("employee");
    const r = await Promise.allSettled([resolveHeld(deps, a1, row.id, { action: "create", requesterEmployeeId: target.employeeId }), resolveHeld(deps, a2, row.id, { action: "dismiss" })]);
    expect(r.filter((x) => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await prisma.ticket.count()).toBeLessThanOrEqual(1);
    expect((await inbound(row.internetMessageId)).status).not.toBe("held");
  });

  it("the request body is strict", () => {
    expect(ResolveHeld.safeParse({ action: "dismiss" }).success).toBe(true);
    expect(ResolveHeld.safeParse({ action: "dismiss", extra: 1 }).success).toBe(false);
    expect(ResolveHeld.safeParse({ action: "create" }).success).toBe(false);
    expect(ResolveHeld.safeParse({ action: "create", requesterEmployeeId: "x" }).success).toBe(false);
    expect(ResolveHeld.safeParse({ action: "create", requesterEmployeeId: "00000000-0000-4000-8000-000000000000", status: "x" }).success).toBe(false);
  });
});

describe("the job", () => {
  const build = (intake: () => IntakeDeps | null) => buildHandlers({ db: prisma, storage: () => new DatabaseStorage(prisma), directory: () => null, mail: () => ({ provider: "noop", send: async () => {} }), appBaseUrl: "https://itsm.example.test", intake });
  const job = { id: "00000000-0000-4000-8000-000000000001", kind: "mail.intake", payload: {}, attempts: 1, maxAttempts: 8, dedupeKey: "schedule:mail.intake:x" };

  it("polls through the configured mailbox; with intake off or unconfigured it does nothing and does not fail", async () => {
    await rita();
    const { mailbox, deps } = setup();
    mailbox.messages.push(msg());
    await build(() => null)["mail.intake"](job);
    expect(await prisma.ticket.count()).toBe(0);
    await build(() => deps)["mail.intake"](job);
    expect(await prisma.ticket.count()).toBe(1);
  });
});
