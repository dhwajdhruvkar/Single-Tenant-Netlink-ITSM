# Email intake (Release 2, 15.4)

Mail sent to the support mailbox becomes a ticket, or a reply on the sender's own ticket. **Off by default** (`EMAIL_INTAKE_ENABLED=false`) and **not verified against a real mailbox**: it needs company IT to grant the Graph application `Mail.ReadWrite` **restricted to the support mailbox** (Exchange RBAC for Applications or an Application Access Policy) `[EXTERNAL]`. Everything below is tested against a fake mailbox and mocked Graph calls only.

## How it works
- A `mail.intake` job runs every 2 minutes (only when enabled and `SUPPORT_MAILBOX` plus the `GRAPH_*` settings are present). It reads up to 25 **unread inbox messages**, oldest first, as plain text, handles each, and marks it read. **Nothing is ever deleted or moved.**
- Each message is handled **once**: `InboundEmail` is unique per Internet-Message-Id. A message that fails for a transient reason stays unread and is retried; after 5 tries in a day it is recorded as failed and marked read so it cannot block the others.

## Defaults `[OPEN]` (confirm with IT)
| Question | Default |
|---|---|
| Who is the sender | matched to an employee by **e-mail address or UPN, never by display name**. Exactly one enabled, eligible employee must match |
| Unknown / ambiguous / disabled / ineligible sender | **held** for an agent (`/desk/inbox`). **Nobody is created from an e-mail address.** The held text is kept only until an agent decides, then erased |
| What the sender can do | they are treated as a **requester only**, whatever their role: an agent's e-mail cannot see or change other tickets |
| New ticket | type incident, channel `email`, requester and creator = the sender, subject cleaned (control and bidi characters removed, 3-200 characters), plain-text body (20,000 characters max). The normal "we received your ticket" notification is the acknowledgement |
| A reply | a ticket reference (`INC0000042`) in the subject, or the same mail conversation as an earlier message from the same person, adds a **public message** from the requester with the quoted history cut. A reference to a ticket that is **not theirs** (requester or creator) is held, so numbers cannot be guessed to write into someone's ticket. A reference to a ticket that does not exist is just a new ticket |
| A reply to a closed ticket | becomes a **new ticket** that says "Follow-up to INC…" |
| Machine mail | auto-replies, bounces, bulk/list mail, our own address, no-reply senders and out-of-office notices are **ignored** (loop protection) |
| Mail bombing | at most **20 messages an hour per sender**; the rest are ignored and counted, not queued |
| Attachments | file attachments (not inline images) go through the normal attachment rules; refused ones are skipped and the count is recorded on the ticket event. If attachments are switched off they are ignored |
| Retention | handled/ignored `InboundEmail` rows (address, subject, no body) are deleted after **90 days**; held ones stay until decided |

## Held mail (agents)
`/desk/inbox` (a link appears on the desk when something is waiting) shows the sender, the reason and the text **as plain text**. An agent picks the employee the ticket is for (normal directory search; they become the requester, the agent the creator) or dismisses it. Either way the stored text is erased, the choice is audited (`intake.create` / `intake.dismiss`), and a second attempt is a 409. API: `GET /api/email-intake/held`, `POST /api/email-intake/held/<id>` (`create` / `dismiss`); 403 for employees.

## Risks to know
- **Replies loop** if another auto-responder answers *our* notification emails without the standard headers. Mitigations: the loop-protection rules above, the 20-an-hour limit, and once-only handling. Graph cannot set `Auto-Submitted` on outgoing mail, so this cannot be fully closed from our side.
- Anyone who can send mail to the mailbox can create tickets *as an employee whose address they spoof* unless Exchange rejects spoofed mail (SPF/DKIM/DMARC). The app trusts the sender address Exchange hands it; company IT should confirm anti-spoofing is enforced on that mailbox.
- A message the app cannot parse (no message id, no valid sender) is left unread in the mailbox for a person.

## Not built
HTML-aware rendering (plain text only), inline images, signatures/disclaimer stripping beyond the quoted-reply cut, CC/forwarding semantics (adding other people as watchers), per-sender allow/deny lists, moving handled mail to a folder, and an admin screen for intake statistics (counts are in the job log: `email intake` entries never contain message text).

## Data
Migration `0009_email_intake` (`InboundEmail`). Config: `EMAIL_INTAKE_ENABLED`, plus the existing `SUPPORT_MAILBOX` and `GRAPH_*`.

## Tests
`tests/unit/intake` (text rules, loop protection, Graph request shapes and id validation, schedule), `tests/integration/intake.test.ts` (33: matching, held cases, once-only, replies and threading, closed tickets, attachments, loop protection, rate limit, poll behaviour, retention, held-mail resolution, the job), `tests/e2e/intake.spec.ts` (held mail in the browser, markup inert, employees blocked).
