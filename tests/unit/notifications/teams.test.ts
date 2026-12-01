import { describe, expect, it, vi } from "vitest";
import { buildCard, escapeCardText, isAllowedWebhookUrl, WebhookTeamsNotifier } from "@/modules/notifications/providers/webhookTeamsNotifier";
import { TeamsNotConfiguredError } from "@/modules/notifications/teamsPorts";
import { resolveTeamsWebhook, WEBHOOK_REF } from "@/platform/teams";

const GOOD = "https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?api-version=2016-06-01&sig=SECRETSIG";
const msg = { title: "New ticket in Desk: INC0000001", facts: [["Reference", "INC0000001"], ["Priority", "P2"]] as [string, string][], linkTitle: "Open ticket", linkUrl: "https://itsm.example.test/desk/tickets/INC0000001" };

describe("which webhook URLs are accepted (no server-side request forgery)", () => {
  it.each([
    GOOD, "https://x.webhook.office.com/webhookb2/abc", "https://abc.powerplatform.com/x", "https://logic.azure.com/x",
  ])("accepts %s", (u) => expect(isAllowedWebhookUrl(u)).toBe(true));
  it.each([
    ["plain http", "http://prod.logic.azure.com/x"],
    ["other host", "https://example.com/x"],
    ["allowed name only in the path", "https://evil.example/logic.azure.com"],
    ["allowed name as a prefix of the host", "https://logic.azure.com.evil.example/x"],
    ["allowed name glued to the host", "https://evillogic.azure.com/x"],
    ["credentials in the URL", "https://user:pw@prod.logic.azure.com/x"],
    ["odd port", "https://prod.logic.azure.com:8443/x"],
    ["loopback", "https://localhost/x"], ["metadata address", "https://169.254.169.254/latest"], ["private ip", "https://10.0.0.5/x"],
    ["not a URL", "not a url"], ["empty", ""], ["javascript", "javascript:alert(1)"], ["file", "file:///etc/passwd"],
  ])("rejects %s", (_n, u) => expect(isAllowedWebhookUrl(u)).toBe(false));
  it("the allowed list can be changed by configuration", () => {
    expect(isAllowedWebhookUrl("https://hooks.company.example/x", ["company.example"])).toBe(true);
    expect(isAllowedWebhookUrl(GOOD, ["company.example"])).toBe(false);
  });
});

describe("card text", () => {
  it("neutralises markdown so ticket text cannot add links, emphasis or mentions", () => {
    const out = escapeCardText("[click](http://evil) **bold** _it_ `code` <at>everyone</at> @here # head\n\nline2");
    expect(out).not.toMatch(/(?<!\\)[\[\]()*_`<>@#]/);
    expect(out).toContain("click");
    expect(out).not.toContain("\n");
  });
  it("builds an Adaptive Card with the facts and one OpenUrl action", () => {
    const card = buildCard({ ...msg, text: "[x](http://evil)" });
    const c = card.attachments[0].content;
    expect(card.type).toBe("message");
    expect(c.type).toBe("AdaptiveCard");
    expect(c.actions).toEqual([{ type: "Action.OpenUrl", title: "Open ticket", url: msg.linkUrl }]);
    expect(JSON.stringify(c.body)).toContain("INC0000001");
    expect(JSON.stringify(c.body)).not.toContain("[x](http");
  });
});

describe("posting", () => {
  const notifier = (impl: (url: string, init: RequestInit) => Promise<Response>) => new WebhookTeamsNotifier({ fetchImpl: impl as never });
  it("posts JSON once and accepts 200/202", async () => {
    for (const status of [200, 202]) {
      const f = vi.fn(async () => new Response(null, { status }));
      await notifier(f).post(GOOD, msg);
      expect(f).toHaveBeenCalledTimes(1);
      const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(GOOD);
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("error"); // never follows a redirect to somewhere else
      expect(JSON.parse(String(init.body)).attachments[0].contentType).toBe("application/vnd.microsoft.card.adaptive");
    }
  });
  it("refuses a disallowed URL without making any request", async () => {
    const f = vi.fn();
    await expect(notifier(f as never).post("http://169.254.169.254/x", msg)).rejects.toBeInstanceOf(TeamsNotConfiguredError);
    expect(f).not.toHaveBeenCalled();
  });
  it("failures are retryable errors that never contain the webhook URL or its signature", async () => {
    for (const make of [
      () => new Response("secret body " + GOOD, { status: 429 }), () => new Response(null, { status: 500 }), () => new Response(null, { status: 400 }),
    ]) {
      const e = await notifier(async () => make()).post(GOOD, msg).catch((x: Error) => x);
      expect(e).toBeInstanceOf(Error);
      expect(String((e as Error).message)).not.toMatch(/SECRETSIG|logic\.azure|secret body/);
    }
    const net = await notifier(async () => { throw new TypeError(`fetch failed for ${GOOD}`); }).post(GOOD, msg).catch((x: Error) => x);
    expect(String((net as Error).message)).not.toMatch(/SECRETSIG|logic\.azure/);
    const to = await notifier(async () => { throw Object.assign(new Error(GOOD), { name: "TimeoutError" }); }).post(GOOD, msg).catch((x: Error) => x);
    expect(String((to as Error).message)).toMatch(/timeout/);
    expect(String((to as Error).message)).not.toContain("SECRETSIG");
  });
  it("429 is reported as throttled so it is clear in the job log", async () => {
    await expect(notifier(async () => new Response(null, { status: 429 })).post(GOOD, msg)).rejects.toThrow(/429 \(throttled\)/);
  });
});

describe("webhook setting names", () => {
  it("only TEAMS_WEBHOOK_* names resolve, so a group setting cannot read other environment variables", () => {
    const env = { TEAMS_WEBHOOK_DESK: " https://x.logic.azure.com/a ", DATABASE_URL: "postgres://secret", AUTH_SECRET: "s", TEAMS_WEBHOOK_EMPTY: "  " };
    expect(resolveTeamsWebhook("TEAMS_WEBHOOK_DESK", env)).toBe("https://x.logic.azure.com/a");
    expect(resolveTeamsWebhook("TEAMS_WEBHOOK_EMPTY", env)).toBeNull();
    expect(resolveTeamsWebhook("TEAMS_WEBHOOK_MISSING", env)).toBeNull();
    for (const bad of ["DATABASE_URL", "AUTH_SECRET", "teams_webhook_desk", "TEAMS_WEBHOOK_", "TEAMS_WEBHOOK_A B", "../TEAMS_WEBHOOK_X", null, undefined, ""]) expect(resolveTeamsWebhook(bad as never, env), String(bad)).toBeNull();
    expect(WEBHOOK_REF.test("TEAMS_WEBHOOK_SERVICE_DESK")).toBe(true);
  });
});
