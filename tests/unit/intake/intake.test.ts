import { describe, expect, it, vi } from "vitest";
import { GraphMailbox, toInbound } from "@/modules/intake/graphMailbox";
import { cleanSubject, extractReference, isAutomated, plainBody, stripQuotedReply } from "@/modules/intake/text";
import { defaultSchedules } from "@/modules/jobs/schedules";

const u = (hex: string) => String.fromCharCode(parseInt(hex, 16)); // control and bidi characters without writing them in the source

describe("extractReference", () => {
  it.each([["Re: [INC0000042] printer", "INC0000042"], ["REQ0001234 laptop", "REQ0001234"], ["fwd: inc0000007", "INC0000007"], ["no reference", null], ["INC12345", null], ["XINC0000042", null], ["INC00000421", null]])("%s", (s, r) => expect(extractReference(s)).toBe(r));
});

describe("cleanSubject", () => {
  it("collapses whitespace, strips control and bidi characters, pads very short subjects, caps the length", () => {
    expect(cleanSubject("  Printer \n\t jam  ")).toBe("Printer jam");
    expect(cleanSubject(`Pay${u("202e")}fdp.exe${u("0007")}${u("2066")}`)).toBe("Pay fdp.exe");
    expect(cleanSubject("")).toBe("(no subject)");
    expect(cleanSubject("   ")).toBe("(no subject)");
    expect(cleanSubject("hi")).toBe("Email: hi");
    const long = cleanSubject("x".repeat(500));
    expect(long).toHaveLength(200);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("stripQuotedReply", () => {
  it.each([
    ["marker line", "Thanks, that worked.\n\nOn Mon, 4 Mar 2026 at 10:00, Alan Agent <alan@example.test> wrote:\n> Did you try rebooting?", "Thanks, that worked."],
    ["original message", "Still broken.\r\n\r\n-----Original Message-----\r\nFrom: Alan\r\nSent: Monday", "Still broken."],
    ["quoted lines", "Yes please.\n> earlier text\n> more", "Yes please."],
    ["outlook header block", "Done.\n\nFrom: Alan Agent\nSent: Monday\nSubject: Re: x\n\nold", "Done."],
    ["underscores", "OK\n________________________________\nFrom: x", "OK"],
    ["no quote", "Just a message\nwith two lines", "Just a message\nwith two lines"],
  ])("%s", (_n, input, out) => expect(stripQuotedReply(input)).toBe(out));
  it("keeps everything when the text starts with a quote (a forward with no comment), and shortens huge text", () => {
    expect(stripQuotedReply("> only quoted\n> text")).toBe("> only quoted\n> text");
    const big = stripQuotedReply("a".repeat(30_000));
    expect(big.length).toBeLessThan(20_100);
    expect(big.endsWith("[message shortened]")).toBe(true);
  });
  it("plainBody gives a placeholder for empty mail and squeezes blank lines", () => {
    expect(plainBody("  \n ")).toBe("(the email had no text)");
    expect(plainBody("a\n\n\n\n\nb")).toBe("a\n\nb");
  });
});

describe("isAutomated (loop protection)", () => {
  const own = "support@example.test";
  const base = { fromAddress: "rita@example.test", subject: "Printer jam", headers: {} as Record<string, string> };
  it("a normal person's message is not automated", () => expect(isAutomated(base, own)).toBe(false));
  it.each([
    ["auto-submitted", { headers: { "auto-submitted": "auto-replied" } }], ["auto-generated", { headers: { "auto-submitted": "auto-generated" } }],
    ["suppress header", { headers: { "x-auto-response-suppress": "All" } }], ["bulk precedence", { headers: { precedence: "bulk" } }], ["list id", { headers: { "list-id": "<news.example>" } }],
    ["empty return path", { headers: { "return-path": "<>" } }], ["our own mailbox", { fromAddress: "Support@Example.test" }], ["mailer-daemon", { fromAddress: "mailer-daemon@example.test" }],
    ["no-reply", { fromAddress: "noreply@vendor.example" }], ["out of office", { subject: "Out of Office: back Monday" }], ["automatic reply", { subject: "Automatic reply: Printer jam" }], ["bounce", { subject: "Undeliverable: Printer jam" }],
  ])("%s", (_n, over) => expect(isAutomated({ ...base, ...over }, own)).toBe(true));
  it("Auto-Submitted: no is a human", () => expect(isAutomated({ ...base, headers: { "auto-submitted": "no" } }, own)).toBe(false));
});

describe("the mail.intake schedule", () => {
  it("only exists when intake is switched on", () => {
    const find = (cfg: Parameters<typeof defaultSchedules>[0]) => defaultSchedules(cfg).find((s) => s.name === "mail.intake");
    expect(find({ directorySyncEnabled: false })?.enabled).toBe(false);
    expect(find({ directorySyncEnabled: true, emailIntakeEnabled: false })?.enabled).toBe(false);
    expect(find({ directorySyncEnabled: false, emailIntakeEnabled: true })).toMatchObject({ enabled: true, intervalMs: 120_000 });
  });
});

describe("GraphMailbox", () => {
  const raw = (over: Record<string, unknown> = {}) => ({ id: "AAMkAGI2THVSAAA=", internetMessageId: "<a@mail>", conversationId: "conv1", subject: "Hi", receivedDateTime: "2026-03-04T10:00:00Z", hasAttachments: true, from: { emailAddress: { address: "rita@example.test", name: "Rita" } }, body: { content: "text" }, internetMessageHeaders: [{ name: "Auto-Submitted", value: "no" }, { name: "X-Other", value: "1" }], ...over });
  const graph = (get: unknown = vi.fn(), patch: unknown = vi.fn()) => ({ get, patch }) as never;

  it("reads the inbox oldest first as plain text, with headers lower-cased; only that mailbox is addressed", async () => {
    const get = vi.fn(async () => ({ value: [raw()] }));
    const box = new GraphMailbox(graph(get), "support@example.test");
    const [m] = await box.listUnread(25);
    const [url, headers] = get.mock.calls[0] as unknown as [string, Record<string, string>];
    expect(url.startsWith("/users/support%40example.test/mailFolders/inbox/messages?")).toBe(true);
    expect(decodeURIComponent(url)).toContain("isRead eq false");
    expect(decodeURIComponent(url)).toContain("receivedDateTime asc");
    expect(url).toContain("%24top=25".replace("%24", "$"));
    expect(headers.Prefer).toContain("text");
    expect(m).toMatchObject({ graphId: "AAMkAGI2THVSAAA=", internetMessageId: "<a@mail>", conversationId: "conv1", fromAddress: "rita@example.test", bodyText: "text", hasAttachments: true });
    expect(m.headers).toEqual({ "auto-submitted": "no", "x-other": "1" });
    expect(m.receivedAt.toISOString()).toBe("2026-03-04T10:00:00.000Z");
  });

  it("skips messages it cannot handle safely (no id, odd id, no message id, no or invalid sender)", () => {
    expect(toInbound(raw({ id: "" }) as never)).toBeNull();
    expect(toInbound(raw({ id: "../../etc" }) as never)).toBeNull();
    expect(toInbound(raw({ internetMessageId: undefined }) as never)).toBeNull();
    expect(toInbound(raw({ from: undefined }) as never)).toBeNull();
    expect(toInbound(raw({ from: { emailAddress: { address: "not an address" } } }) as never)).toBeNull();
    expect(toInbound(raw() as never)).not.toBeNull();
  });

  it("an empty or missing answer is an empty list; limits are bounded", async () => {
    const get = vi.fn(async () => null);
    expect(await new GraphMailbox(graph(get), "support@example.test").listUnread(9999)).toEqual([]);
    expect(String((get.mock.calls[0] as unknown[])[0])).toContain("top=50");
  });

  it("keeps only real file attachments within the size limit and decodes them", async () => {
    const b64 = (s: string) => Buffer.from(s).toString("base64");
    const get = vi.fn(async () => ({ value: [
      { "@odata.type": "#microsoft.graph.fileAttachment", name: "a.txt", contentType: "text/plain", size: 5, contentBytes: b64("hello") },
      { "@odata.type": "#microsoft.graph.fileAttachment", name: "logo.png", isInline: true, size: 5, contentBytes: b64("x") },
      { "@odata.type": "#microsoft.graph.itemAttachment", name: "forwarded", size: 5, contentBytes: b64("x") },
      { "@odata.type": "#microsoft.graph.fileAttachment", name: "big.bin", size: 5000, contentBytes: b64("x") },
      { "@odata.type": "#microsoft.graph.fileAttachment", name: "empty.txt", size: 0, contentBytes: "" },
    ] }));
    const out = await new GraphMailbox(graph(get), "support@example.test").attachments("AAMkAGI2THVSAAA=", 1000);
    expect(out.map((a) => [a.name, a.bytes.toString()])).toEqual([["a.txt", "hello"]]);
    expect(String((get.mock.calls[0] as unknown[])[0])).toBe("/users/support%40example.test/messages/AAMkAGI2THVSAAA%3D/attachments?$select=name,contentType,size,isInline,contentBytes");
  });

  it("marks read with PATCH on that message only, and refuses an id that is not a Graph id", async () => {
    const patch = vi.fn(async () => 200);
    const box = new GraphMailbox(graph(vi.fn(), patch), "support@example.test");
    await box.markRead("AAMkAGI2THVSAAA=");
    expect(patch).toHaveBeenCalledWith("/users/support%40example.test/messages/AAMkAGI2THVSAAA%3D", { isRead: true });
    await box.markRead("x/../../users/boss@example.test");
    await box.attachments("../x", 10);
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it("needs a real mailbox address", () => {
    expect(() => new GraphMailbox(graph(), "not-an-address")).toThrow();
  });
});
