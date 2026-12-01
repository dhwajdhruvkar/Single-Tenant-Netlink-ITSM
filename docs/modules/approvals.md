# Ticket approvals (Release 2, 15.2)

**Everything here is a documented default (`[OPEN]`): the company's approval process is unconfirmed.** It is off unless `APPROVALS_ENABLED=true` **and** a category is flagged "Needs manager approval" (admin, `/admin/categories`; the column appears only when the feature is on). The "service catalog with forms" part of 15.2 is **not built**: the launch category tree stands in for catalog items, and a flagged category is the only thing that triggers an approval.

## Flow
1. A ticket is created in a flagged category (self-service or logged by an agent). It is created as usual, then immediately put **on hold, "awaiting approval"**, and the SLA clock is **stopped** from creation.
2. The approver is the **requester's manager** (`Employee.managerId`, synced from the directory). They get an in-app notice and an email linking to **`/my/approvals`**, which shows the request text (they cannot open the ticket itself, as they are not its requester) and Approve / Reject buttons. "Approvals waiting for you (n)" also appears on "My tickets".
3. **Approve:** the ticket continues (`assigned` if it already has an assignee, otherwise `new`), the clock resumes with the waiting time credited, and the group is told (the "new ticket in your group" notice is held back until now). **Reject:** a reason (3+ characters) is required; the ticket is **cancelled** and the requester sees the reason on the ticket and in their notification.
4. While it waits, **nobody can resume, hold or resolve it** (422 `APPROVAL_PENDING`); the ticket page offers only "Cancel". The requester (or an agent) may cancel, which withdraws the approval; a later decision attempt is a 409 `APPROVAL_CLOSED`.

## Rules that protect people from the feature
- **It never traps a request.** If the requester has no manager on record, the manager is disabled/removed/not eligible, or is the requester themself, the ticket proceeds normally and an `approval_skipped` event (and audit row) records the reason.
- **Only the named approver can decide.** Anyone else, including admins, the requester and agents, gets exactly the 404 they would get for an approval that does not exist (tested). Two simultaneous opposite decisions produce one winner and a 409 for the other.
- Agents cannot choose the "awaiting approval" hold reason (`StatusChange` does not accept it); only the approval flow sets and lifts it.
- Audit rows: `approval.request`, `approval.decide`, `approval.skipped`; the comment text is not copied into the audit trail (it is on the approval and shown to the requester).

## Not built (decide with IT)
Reminders and expiry of unanswered approvals, delegation and out-of-office, more than one step or approver, approval by someone other than the requester's manager (e.g. a cost-centre owner), approving from the notification email, catalog items with their own forms, and approvals for change requests (15.3).

## Data
Migration `0007_approvals`: `Category.requiresApproval`, the `Approval` table (one row per request: ticket, approver, step, state, comment, requester of the approval, decided-at) and the `awaiting_approval` hold reason. `Approval` is `@@unique([ticketId, approverEmployeeId, step])` so the same approval cannot be requested twice.

## Tests
`tests/integration/approvals.test.ts` (20: creation, every skip rule, approve/reject, assignee case, SLA credit, 404-for-everyone-else, double and simultaneous decisions, blocking while waiting, withdrawal, visibility, notifications, admin flag), `tests/e2e/approvals.spec.ts` (the whole journey in a browser with `APPROVALS_ENABLED=true`), plus the route-inventory and strict-schema suites.
