# Teams notifications (Release 2, 15.5)

A group can have a Teams channel that receives a short card when something needs the whole group's attention.

## How it works
- **Off by default.** `TEAMS_NOTIFICATIONS_ENABLED=false` means no Teams job is ever created and nothing is posted.
- **One webhook per group.** In `/admin/groups` an admin gives the group the **name** of a server setting, for example `TEAMS_WEBHOOK_SERVICE_DESK`. The webhook URL (a Teams "Workflows" URL, which is a secret) is that setting's value in the environment (Vercel variable or company-server environment). **The URL is never stored in the database, shown in a screen, put in a job, logged, or included in an error.** Only names starting `TEAMS_WEBHOOK_` are ever read, so a group setting cannot be used to read `DATABASE_URL` or any other variable.
- **Events `[OPEN]`:** (1) a ticket arrives in the group, (2) an SLA breach (response or resolution) on a ticket in the group. Nothing else. One job per event and ticket (dedupe key), sent by a separate `notify.teams` job so a Teams outage retries with backoff and never blocks in-app notifications or email.
- **Content `[OPEN]`:** reference, priority, status, group name and an "Open ticket" link; **no subject, description or requester name** unless `TEAMS_INCLUDE_SUBJECT=true`. Any text is escaped so ticket text cannot add links, mentions or formatting to the channel.
- **Safety:** the server only posts to `https` URLs on Microsoft hosts (`logic.azure.com`, `webhook.office.com`, `powerplatform.com`; change with `TEAMS_WEBHOOK_ALLOWED_HOSTS`), without credentials in the URL, on port 443, never following redirects, with a 10 s timeout. A wrong setting cannot make the server call an internal address.
- **Failures** are visible: a missing or disallowed setting makes the job fail (dead job, see the incident runbook) with a message naming the setting and group, not the URL. A Teams 429/5xx is retried.
- **Admin test button:** "Send test message" on a group (admin only, 10 a minute, audited as `group.teams_test`) posts a harmless card and reports what is wrong in plain words.

## Setup (company IT)
1. In the Teams channel create a Workflow "Post to a channel when a webhook request is received" and copy its URL.
2. Add the URL as a server setting named e.g. `TEAMS_WEBHOOK_SERVICE_DESK`; set `TEAMS_NOTIFICATIONS_ENABLED=true`; redeploy.
3. In `/admin/groups` enter that name for the group and press "Send test message".

## Not verified
Posting to a real Teams channel has **not** been done (no webhook exists). Everything is tested against a fake notifier and a fake `fetch`: URL rules (unit), job creation, content, privacy, retries, admin flow (integration), and the screen states (component). The card is a standard Adaptive Card in the Workflows `message` envelope; confirm its look in a test channel before enabling.
