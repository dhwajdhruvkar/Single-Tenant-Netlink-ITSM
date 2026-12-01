import type { TeamsMessage, TeamsNotifier } from "../teamsPorts";
import { TeamsNotConfiguredError } from "../teamsPorts";

// Posts an Adaptive Card to a Teams "Workflows" (Power Automate) webhook. Safety rules:
//  - the URL must be https and its host must be (a subdomain of) an allowed Microsoft host, so a mistyped or tampered setting cannot make the server call
//    an internal address or an arbitrary site (server-side request forgery);
//  - redirects are not followed; the request has a timeout; the response body is never read into logs;
//  - the URL itself is a secret: it is never logged and never included in an error message.

export const DEFAULT_ALLOWED_HOSTS = ["logic.azure.com", "webhook.office.com", "powerplatform.com"];

export function isAllowedWebhookUrl(raw: string, allowedHosts: readonly string[] = DEFAULT_ALLOWED_HOSTS): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase();
  return allowedHosts.some((a) => host === a.toLowerCase() || host.endsWith(`.${a.toLowerCase()}`));
}

/** Teams renders a small markdown subset in card text; neutralise it so ticket text cannot add links, emphasis or mentions. */
export function escapeCardText(s: string): string {
  return s.replace(/[\\`*_{}\[\]()#+\-!|<>~@]/g, (c) => `\\${c}`).replace(/\s+/g, " ").trim();
}

export function buildCard(m: TeamsMessage) {
  return {
    type: "message",
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      contentUrl: null,
      content: {
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
        type: "AdaptiveCard",
        version: "1.4",
        body: [
          { type: "TextBlock", text: escapeCardText(m.title), weight: "Bolder", size: "Medium", wrap: true },
          { type: "FactSet", facts: m.facts.map(([title, value]) => ({ title: escapeCardText(title), value: escapeCardText(value) })) },
          ...(m.text ? [{ type: "TextBlock", text: escapeCardText(m.text), wrap: true }] : []),
        ],
        actions: [{ type: "Action.OpenUrl", title: escapeCardText(m.linkTitle), url: m.linkUrl }],
      },
    }],
  };
}

export class WebhookTeamsNotifier implements TeamsNotifier {
  readonly provider = "webhook" as const;
  constructor(private readonly opts: { allowedHosts?: readonly string[]; fetchImpl?: typeof fetch; timeoutMs?: number } = {}) {}

  async post(webhookUrl: string, message: TeamsMessage): Promise<void> {
    if (!isAllowedWebhookUrl(webhookUrl, this.opts.allowedHosts)) throw new TeamsNotConfiguredError("The Teams webhook setting is not an https URL on an allowed Microsoft host.");
    const f = this.opts.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await f(webhookUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(buildCard(message)), redirect: "error", signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000) });
    } catch (e) {
      // the fetch error can carry the URL: replace it with a generic message
      throw new Error(`Teams webhook request failed (${(e as Error).name === "TimeoutError" ? "timeout" : "network"})`);
    }
    if (res.status >= 200 && res.status < 300) return;
    throw new Error(`Teams webhook answered ${res.status}${res.status === 429 ? " (throttled)" : ""}`);
  }
}
