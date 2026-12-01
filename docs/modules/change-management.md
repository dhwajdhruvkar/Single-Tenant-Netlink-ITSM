# Change management (Release 2, 15.3)

**Every rule here is a documented default (`[OPEN]`): the company's change process and CAB are unconfirmed.** The feature is off unless `CHANGES_ENABLED=true`; when off, its pages are 404 and every `/api/changes*` and `/api/admin/change-settings` route answers 404 (tested). Confirm or change each default with IT before enabling.

## What exists
- **Change requests** (`/desk/changes`, `/api/changes`): reference `CHG0000001`, type, risk, impact, title, description, implementation / back-out / test plans, planned and actual window (all times UTC), owner (defaults to the requester), optional group.
- **CAB voting**, **lifecycle**, **change calendar** (`/desk/changes/calendar`: 4 weeks at a time, overlaps flagged), **linking tickets** to a change (agents; only tickets the person may see), **history** (from the audit log), notifications, and the CAB setting (`/admin/changes`, admin).

## Defaults to confirm
| Question | Default |
|---|---|
| Who sees and raises changes | agents and above (`change.view`, `change.create`); employees and submitters see nothing (403) |
| Who can move a change along | its requester, its owner, or a manager/admin (`change.manage`); another agent gets 404. The CAB only votes |
| Types | **standard** = pre-approved (submitting approves it); **normal** = the CAB decides; **emergency** = one CAB approval is enough |
| Who is on the CAB | a list an admin sets (`/admin/changes`); each member must be an active agent, manager or admin who has signed in. The requester never votes on their own change |
| Normal vote | approved when **more than half** of the CAB approve; rejected as soon as **half or more** reject (so in a CAB of two, one rejection settles it) |
| Emergency vote | approved by the first approval; rejected only if **everyone** rejects |
| A reason | required to reject (3+ characters) |
| What a submission needs | normal and emergency: an implementation plan and a back-out plan; normal also a planned window. Standard: nothing extra |
| Lifecycle | draft → submitted → approved / rejected → scheduled → implementing → completed / failed → closed; also withdraw (submitted → draft, cancels the vote), rework (rejected → draft), cancel (until it starts). Normal changes are *scheduled* before they start; **emergency** changes may start straight after approval |
| Editing | a **draft** only. To change a submitted change, withdraw it, edit, and resubmit (a fresh vote) |
| Calendar | shows approved, scheduled and implementing changes and submitted ones as "tentative". An **overlap is shown, never blocked**; changes that merely touch do not conflict |
| After the fact | actual start and end are stamped by "Start implementing" and "Mark completed/failed" |

## Safety properties (tested)
- Someone without an open vote on a change gets exactly the 404 of a change that does not exist; a second or simultaneous vote from the same member counts once; a settled vote cancels the remaining open votes and sends one notification.
- Stale edits are a 409 `STALE_VERSION`; the database refuses a planned window that ends before it starts.
- Linking a ticket the person cannot see is "not found" (same answer as a ticket that does not exist); the change page lists only the linked tickets the viewer may see.
- Notifications are exactly-once per person per event (dedupe keys): CAB members who still have a vote are asked when a change is submitted; requester and owner hear the outcome. Emails use the existing retryable `notify.email` job.
- Every step is audited (`change.create/update/status/vote/link_ticket/unlink_ticket/cab_update`).
- New permissions `change.view`, `change.create`, `change.manage` are in the permission matrix test; the new routes are covered by the route-inventory and strict-schema suites.

## Not built
Change templates, recurring changes, blackout/freeze windows (conflicts are informational only), risk scoring, post-implementation review, CAB meetings and agendas, linking changes to approvals on tickets (15.2 is separate), email invitations with approve links, and a change field on the ticket page itself (the link is visible from the change).

## Data
Migration `0008_change_management`: `ChangeRequest`, `ChangeApproval` (deviation from the design sketch, which reused `Approval`: a separate table keeps ticket approvals untouched), `ChangeTicketLink`, two CHECK constraints on the windows. CAB membership is the company setting `change.cabEmployeeIds`.

## Tests
`tests/integration/changes.test.ts` (21), `tests/unit/platform/featureFlags.test.ts`, `tests/e2e/changes.spec.ts` (raise, submit, CAB votes in the browser, schedule, calendar conflict, employee blocked).
