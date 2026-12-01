# Microsoft Entra manual checklist (staging, real test accounts)

**Status: NOT run.** It needs the Entra app registration, role assignment and test accounts, which are `[EXTERNAL]` (company IT) and not provided yet.
Prerequisites and configuration values: `docs/planning/INFRASTRUCTURE_AND_DEPLOYMENT.md` section 3. Use one test account per role: employee (no role), submitter, agent, manager, admin, plus a guest from another tenant and an unassigned user.

| # | Check | Expected | Result | Notes |
|---|---|---|---|---|
| 1 | Employee with no special role signs in | Lands on "My tickets"; `/desk` shows the forbidden page | | |
| 2 | Agent, manager and admin sign in | Each sees only their screens; API calls match the permission matrix | | |
| 3 | A user not assigned to the enterprise app | Entra blocks sign-in (assignment required) | | |
| 4 | A guest from another tenant | Denied (Entra, or the app's `tid` check, which lands on `/access-denied`) | | |
| 5 | Remove a role in Entra, sign in again | The role is gone in the app | | |
| 6 | Disable the user in Entra | New sign-in blocked; after the directory sync, the existing session gets 401 | | |
| 7 | MFA / Conditional Access | Prompts follow company policy (observed, not implemented by the app) | | |
| 8 | Sign out, then Back | Session cleared; no ticket data shown | | |
| 9 | Form B (assisted) shows correct directory data; Form A search finds a newly added Entra user | Correct data; Graph fallback finds the new user | | |
| 10 | Mailbox scope: try to send as a mailbox other than the support mailbox | Fails (Application Access Policy / RBAC) | | |
| 11 | Sign-in under the production Content-Security-Policy | The redirect to Microsoft and back works (the policy allows form posts to `login.microsoftonline.com`) | | Not exercised before; check first |
| 12 | `Employee.entraObjectId` is the key: rename a user's UPN in Entra | Same person, same tickets after the next sign-in | | |
| 13 | `AuditLog` after the sign-in, a denied sign-in and a sign-out | Rows `auth.signin`, `auth.signin_denied` (with the reason) and `auth.signout` exist | | |
| 14 | The ID token for a test user | Really contains `oid`, `tid`, `roles` and `preferred_username` | | |

Evidence to keep: screenshots, the date, the tenant and app registration ids, tester name.
