# User acceptance test scripts (Phase 14)

**Status: written, NOT executed by IT staff.** UAT needs real (non-demo) Entra accounts on staging, which does not exist yet (Phases 12 and 13 need the owner's written approval).
Script 1 is also automated as a browser test (`tests/e2e/journey.spec.ts`, local database, minted sessions) so regressions are caught earlier; that is **not** a substitute for UAT.

How to use: one tester per persona, a staging environment with synthetic data, real test accounts (one per role, see `entra-checklist.md`). For every step record **Actual**, mark Pass/Fail,
and log each defect with a severity (S1 blocks go-live, S2 needs a workaround, S3 cosmetic). The IT manager signs at the end.

| # | Persona | Script | Expected |
|---|---|---|---|
| 1 | Employee, Agent | Report an issue with a screenshot; triage; ask for information; reply; resolve; reopen; confirm | see 1 below |
| 2 | Agent | Log a phone call for an employee (assisted form) | ticket shows the employee as requester and the agent as creator; the employee is notified |
| 3 | Agent / triage | Assign and reassign between groups and people | the ticket appears in the new queue; the old assignee loses it; history shows who did it |
| 4 | Employee | Cancel an own ticket while `new`; try to open someone else's by changing the URL | cancelled; the other ticket is "not found" |
| 5 | Agent | Put a ticket on hold for a vendor; watch the SLA clock | the clock keeps running for hold reasons that do not pause it (default: only "waiting for the requester" pauses) |
| 6 | Manager | Dashboard for the last 30 days; download the CSV; open it in Excel | numbers match the queue; CSV opens with correct accents; no cell starts with `=`, `+`, `-` or `@` |
| 7 | Admin | Edit a group, add and remove a member; edit an SLA policy | changes apply to the next ticket; audit entries exist |
| 8 | Everyone | Notifications: bell, email (if enabled) | right people notified; internal notes never reach the requester |
| 9 | Employee | Resolved ticket left alone for the auto-close period | closed automatically with an event |
| 10 | Any | Sign out; press Back | no ticket data is shown |

## Script 1 in detail
| Step | Who | Action | Expected | Actual | P/F |
|---|---|---|---|---|---|
| 1.1 | Employee | New ticket: choose "Something is broken", subject, description, attach a screenshot, submit | Lands on the ticket with a reference like INC0000042; the screenshot is listed | | |
| 1.2 | Employee | Try to attach a `.exe` | Refused with a clear message | | |
| 1.3 | Agent (triage) | Open the unassigned queue | The new ticket is listed | | |
| 1.4 | Agent | Assign to me, Start work | Status "in progress", assignee shown | | |
| 1.5 | Agent | Put on hold: waiting for the requester; send a public reply with a question | On hold; the employee gets a notification | | |
| 1.6 | Agent | Add an internal note | Visible to agents only | | |
| 1.7 | Employee | Open the ticket; read the question; reply | Reply visible; ticket back in progress; no internal note visible | | |
| 1.8 | Agent | Resolve with notes | Status "resolved"; the employee is notified | | |
| 1.9 | Employee | "Reopen, it is not fixed" | Back in progress | | |
| 1.10 | Agent | Resolve again | Resolved | | |
| 1.11 | Employee | "Confirm it is resolved" | Closed; reopen count is 1 | | |

## Defect log
| ID | Script/step | Severity | Description | Owner | Status |
|---|---|---|---|---|---|

## Sign-off
| Role | Name | Decision (accepted / accepted with conditions / rejected) | Date | Signature |
|---|---|---|---|---|
| IT manager | | | | |
| Service desk lead | | | | |
| Owner | | | | |
