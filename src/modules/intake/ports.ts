// Mailbox port for email intake (Release 2, 15.4). Core logic never calls Graph directly; the Graph implementation lives in ./graphMailbox.

export interface InboundMessage {
  /** the provider's id, used only to fetch attachments and mark the message read */
  graphId: string;
  /** Internet-Message-Id: the identity used to make sure a message is handled once */
  internetMessageId: string;
  conversationId: string | null;
  subject: string;
  fromAddress: string;
  fromName: string | null;
  receivedAt: Date;
  /** plain text */
  bodyText: string;
  /** header names in lower case */
  headers: Record<string, string>;
  hasAttachments: boolean;
}

export interface InboundAttachment { name: string; contentType: string; bytes: Buffer }

export interface MailboxReader {
  /** Unread messages in the inbox, oldest first. */
  listUnread(limit: number): Promise<InboundMessage[]>;
  /** File attachments (not inline images), each already limited in size. Never throws for a single bad attachment. */
  attachments(graphId: string, maxBytes: number): Promise<InboundAttachment[]>;
  markRead(graphId: string): Promise<void>;
}
