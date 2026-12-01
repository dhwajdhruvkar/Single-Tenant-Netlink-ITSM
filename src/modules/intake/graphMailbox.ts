import type { GraphClient } from "@/modules/directory/graph/graphClient";
import type { InboundAttachment, InboundMessage, MailboxReader } from "./ports";

// Reads the support mailbox through Microsoft Graph with the app-only token. Needs the application permission Mail.ReadWrite, which MUST be restricted to the
// support mailbox with Exchange RBAC for Applications / an Application Access Policy by company IT [EXTERNAL]; otherwise it can read every mailbox.
// Only the inbox is read; nothing is ever deleted or moved: a handled message is just marked read.

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const GRAPH_ID = /^[A-Za-z0-9_=\-]{10,2000}$/;
const BODY_AS_TEXT = { Prefer: 'outlook.body-content-type="text"' };

interface RawMessage {
  id: string; internetMessageId?: string; conversationId?: string; subject?: string; receivedDateTime?: string; hasAttachments?: boolean;
  from?: { emailAddress?: { address?: string; name?: string } }; body?: { content?: string };
  internetMessageHeaders?: { name: string; value: string }[];
}

export function toInbound(r: RawMessage): InboundMessage | null {
  const from = r.from?.emailAddress?.address;
  // a message without an id or a usable sender cannot be handled safely; it stays in the mailbox for a person
  if (!r.id || !GRAPH_ID.test(r.id) || !r.internetMessageId || !from || !EMAIL.test(from)) return null;
  const headers: Record<string, string> = {};
  for (const h of r.internetMessageHeaders ?? []) if (h?.name) headers[h.name.toLowerCase()] = String(h.value ?? "");
  return {
    graphId: r.id, internetMessageId: r.internetMessageId.slice(0, 500), conversationId: r.conversationId ?? null, subject: r.subject ?? "", fromAddress: from, fromName: r.from?.emailAddress?.name ?? null,
    receivedAt: r.receivedDateTime ? new Date(r.receivedDateTime) : new Date(), bodyText: r.body?.content ?? "", headers, hasAttachments: Boolean(r.hasAttachments),
  };
}

export class GraphMailbox implements MailboxReader {
  constructor(private readonly graph: Pick<GraphClient, "get" | "patch">, private readonly mailbox: string) {
    if (!EMAIL.test(mailbox)) throw new Error("SUPPORT_MAILBOX must be an email address.");
  }
  private base() { return `/users/${encodeURIComponent(this.mailbox)}`; }

  async listUnread(limit: number): Promise<InboundMessage[]> {
    const top = Math.min(Math.max(limit, 1), 50);
    // Graph needs the $orderby property to appear in the $filter as well
    const q = `$filter=${encodeURIComponent("isRead eq false and receivedDateTime ge 1900-01-01T00:00:00Z")}&$orderby=${encodeURIComponent("receivedDateTime asc")}&$top=${top}&$select=id,internetMessageId,conversationId,subject,from,receivedDateTime,body,hasAttachments,internetMessageHeaders`;
    const res = await this.graph.get<{ value?: RawMessage[] }>(`${this.base()}/mailFolders/inbox/messages?${q}`, BODY_AS_TEXT);
    return (res?.value ?? []).map(toInbound).filter((m): m is InboundMessage => m !== null);
  }

  async attachments(graphId: string, maxBytes: number): Promise<InboundAttachment[]> {
    if (!GRAPH_ID.test(graphId)) return [];
    const res = await this.graph.get<{ value?: { "@odata.type"?: string; name?: string; contentType?: string; size?: number; isInline?: boolean; contentBytes?: string }[] }>(
      `${this.base()}/messages/${encodeURIComponent(graphId)}/attachments?$select=name,contentType,size,isInline,contentBytes`,
    );
    const out: InboundAttachment[] = [];
    for (const a of res?.value ?? []) {
      if (a["@odata.type"] !== "#microsoft.graph.fileAttachment" || a.isInline || !a.contentBytes || !a.name) continue;
      if ((a.size ?? 0) > maxBytes) continue;
      const bytes = Buffer.from(a.contentBytes, "base64");
      if (bytes.length === 0 || bytes.length > maxBytes) continue;
      out.push({ name: a.name, contentType: a.contentType ?? "application/octet-stream", bytes });
    }
    return out;
  }

  async markRead(graphId: string): Promise<void> {
    if (!GRAPH_ID.test(graphId)) return;
    await this.graph.patch(`${this.base()}/messages/${encodeURIComponent(graphId)}`, { isRead: true });
  }
}
