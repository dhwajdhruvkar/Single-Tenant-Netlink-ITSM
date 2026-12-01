# Break-glass administrator access

For the rare case where **nobody can administer the application any other way**, for example the Entra role assignment is broken, or the only admin left the company, and an administrator is needed now. This grants the `admin` role by hand, with an audit record, and is meant to be temporary.

## Who may do it, and when
- Only someone who already holds the **database owner role** (`itsm_migrator`) or equivalent: that is the control. The running application has no code path that gives anyone admin outside the normal Entra mapping and the admin screens, so this is deliberately an operator action on the database.
- Only with an **incident or change reference** and a one-sentence **reason**, approved by the IT manager (or the owner if the IT manager is the person affected). Two people present: one runs, one checks.
- Normal route first: assign the Entra app role (`ITSM.Admin`) to the person in Entra. They get it at their next sign-in. Use break-glass only when that cannot be done in time.

## Grant
The person is identified by **Entra object id (`oid`)**, never by e-mail, and must have **signed in at least once** (that creates their account) and not be disabled.
```bash
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 \
  -v oid='<Entra object id>' -v reason='<why, one sentence>' -v ticket='<INC-123>' \
  -f prisma/ops/break_glass_grant_admin.sql
```
It does everything in one transaction: adds a **manual** `admin` role (manual roles survive the next sign-in, which replaces only Entra-sourced ones), sets their effective role, and writes the audit row `role.grant_break_glass` with the reason, ticket, the old role and the database user who ran it. It takes effect on the person's next request (the application re-reads the database on every request); they do not need to sign in again. A wrong or unknown `oid`, a disabled account or a missing argument stops with an error and a non-zero exit code and **changes nothing**.

## Follow-up (same day)
1. Tell the person and the IT manager; record the grant in the incident.
2. Fix the underlying problem (restore the Entra assignment).
3. **Revoke** the manual grant when it is no longer needed:
```bash
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -v oid='<oid>' -v reason='<why>' -v ticket='<INC-123>' -f prisma/ops/break_glass_revoke_admin.sql
```
It removes only the manual `admin` role, recomputes the effective role from what remains, signs the person out (session version +1), and writes `role.revoke_break_glass`.
4. Review: `SELECT "occurredAt", action, "entityId", changes FROM "AuditLog" WHERE action LIKE 'role.%break_glass' ORDER BY id DESC;` and what that person did while they held the role: `SELECT "occurredAt", action, "entityType", "entityId" FROM "AuditLog" WHERE "actorEmployeeId" = '<employee id from the grant row>' ORDER BY id DESC LIMIT 200;`

## Checked
`tests/integration/breakGlass.test.ts` runs the real scripts with `psql`: grant by `oid`, the audit row, the application honouring the role, survival of the Entra sync, idempotence, refusal of unknown or disabled accounts, missing arguments and an e-mail address (all non-zero exit, nothing changed), and revoke (fallback to the highest remaining role, sessions invalidated, audited).
