// Pure helpers for turning an email into ticket text. All of them are defensive: mail is attacker-controlled input.

export const MAX_BODY = 20_000;
export const MAX_SUBJECT = 200;

/** A ticket reference mentioned in a subject, e.g. "Re: [INC0000042] printer". */
export function extractReference(subject: string): string | null {
  const m = /\b(INC|REQ)(\d{7})\b/i.exec(subject);
  return m ? `${m[1].toUpperCase()}${m[2]}` : null;
}

/** Collapse whitespace and control characters; 3 to 200 characters (a ticket needs 3). */
export function cleanSubject(subject: string): string {
  const s = subject.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
  if (s.length === 0) return "(no subject)";
  const padded = s.length < 3 ? `Email: ${s}` : s;
  return padded.length > MAX_SUBJECT ? `${padded.slice(0, MAX_SUBJECT - 1)}…` : padded;
}

const QUOTE_MARKERS: RegExp[] = [
  /^-{2,}\s*(original message|forwarded message|ursprüngliche nachricht)\s*-{2,}\s*$/i,
  /^_{5,}\s*$/,
  /^on .{5,200}\bwrote:\s*$/i,
  /^le .{5,200}\bécrit\s*:\s*$/i,
  /^from:\s.+$/i, // the header block of a quoted message (only honoured after some real text, see below)
  /^>+\s?/, // the start of quoted lines
];

/**
 * The part of a reply the person actually wrote: everything above the first quoted-reply marker. If a marker is the very first thing (a forward with no
 * comment) the whole text is kept so nothing is lost. Capped at 20,000 characters.
 */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (QUOTE_MARKERS.some((re) => re.test(lines[i].trim()))) { cut = i; break; }
  }
  const head = lines.slice(0, cut).join("\n").trim();
  const out = head.length > 0 ? head : text.replace(/\r\n?/g, "\n").trim();
  return out.length > MAX_BODY ? `${out.slice(0, MAX_BODY)}\n[message shortened]` : out;
}

export function plainBody(text: string): string {
  const t = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.length === 0 ? "(the email had no text)" : t.length > MAX_BODY ? `${t.slice(0, MAX_BODY)}\n[message shortened]` : t;
}

const BOUNCE_SENDER = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounce[sd]?|noreply)[+@]/i;
const AUTO_SUBJECT = /^\s*(automatic reply|auto(-|\s)?reply|out of office|undeliverable|delivery status notification|delivery has failed|failure notice|returned mail|abwesenheit)/i;

/**
 * Machine-generated mail must never become a ticket, or two automatic systems could answer each other forever (loop protection). True for: auto-submitted
 * or auto-response headers, bulk/list precedence, our own mailbox, bounce/no-reply senders, empty return-path, and out-of-office or bounce subjects.
 */
export function isAutomated(m: { fromAddress: string; subject: string; headers: Record<string, string> }, ownMailbox: string): boolean {
  const h = m.headers;
  const auto = h["auto-submitted"]?.trim().toLowerCase();
  if (auto && auto !== "no") return true;
  if ("x-auto-response-suppress" in h || "x-autoreply" in h || "x-autorespond" in h || "list-id" in h || "list-unsubscribe" in h) return true;
  if (/^(bulk|junk|list|auto_reply)$/i.test(h["precedence"]?.trim() ?? "")) return true;
  if (h["return-path"]?.trim() === "<>") return true;
  const from = m.fromAddress.trim().toLowerCase();
  if (from === ownMailbox.trim().toLowerCase()) return true;
  return BOUNCE_SENDER.test(from) || AUTO_SUBJECT.test(m.subject);
}
