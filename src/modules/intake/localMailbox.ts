import { archiveInboxFile, listCaptures } from "@/modules/local/captureStore";
import type { InboundAttachment, InboundMessage, MailboxReader } from "./ports";

/** The JSON shape of a test message dropped into LOCAL_CAPTURE_DIR/inbox (scripts/demo-inbound-mail.mjs writes these). */
export interface LocalInboxFile {
  from: string;
  fromName?: string;
  subject: string;
  body: string;
  messageId?: string;
  conversationId?: string;
  receivedAt?: string;
}

/**
 * Local demo only (EMAIL_INTAKE_PROVIDER=local): the support "mailbox" is a folder. Each file is one unread message; marking it read moves it
 * to inbox/processed. The normal intake service does everything else (sender matching, holding unknown senders, rate limits, replies).
 */
export class LocalMailbox implements MailboxReader {
  constructor(private readonly root: string) {}

  async listUnread(limit: number): Promise<InboundMessage[]> {
    const files = await listCaptures<LocalInboxFile>(this.root, "inbox", limit, { oldestFirst: true });
    return files
      .filter((f) => typeof f.data?.from === "string" && typeof f.data.subject === "string" && typeof f.data.body === "string")
      .map(({ file, data }) => ({
        graphId: file,
        internetMessageId: data.messageId ?? `<${file.replace(/\.json$/, "")}@local-demo.invalid>`,
        conversationId: data.conversationId ?? null,
        subject: data.subject.slice(0, 500),
        fromAddress: data.from,
        fromName: data.fromName ?? null,
        receivedAt: data.receivedAt && !Number.isNaN(Date.parse(data.receivedAt)) ? new Date(data.receivedAt) : new Date(),
        bodyText: data.body.slice(0, 100_000),
        headers: {},
        hasAttachments: false,
      }));
  }

  async attachments(): Promise<InboundAttachment[]> {
    return []; // test messages carry no attachments
  }

  async markRead(graphId: string): Promise<void> {
    await archiveInboxFile(this.root, graphId);
  }
}
