# Feature availability: local demo vs company deployment

| Area | Local demo (`npm run dev`) | Company deployment (VM, `APP_ENV=production`) |
|---|---|---|
| Sign-in | Synthetic personas with a generated password (`AUTH_MODE=demo`) | **Microsoft Entra ID only.** Demo sign-in is refused. |
| Roles | Granted by the demo seed (manual grants) | Entra app roles (`ITSM.Agent`, `ITSM.Manager`, `ITSM.Admin`, `ITSM.Submitter`) and audited manual grants |
| Authorisation (RBAC, record access, CSRF, rate limits, audit) | **Real**, the same code | Real |
| Tickets, assignment, statuses, replies, internal notes | Real | Real |
| SLA timers, breaches, calendars, holidays | Real (worker) | Real (worker) |
| Approvals, changes and CAB, knowledge base, canned responses | Real (enabled in the generated `.env.local`) | Real, behind `APPROVALS_ENABLED` and `CHANGES_ENABLED` |
| Reports and CSV export | Real | Real |
| Background jobs | Real worker process | Real worker process (or cron endpoint) |
| Directory (people, managers, eligibility) | **Simulated:** built-in synthetic directory through the real sync | Microsoft Graph (`User.Read.All`) |
| Outbound e-mail | **Simulated:** captured to files, never sent; `+fail@` simulates failures | Graph `Mail.Send` from `SUPPORT_MAILBOX` |
| E-mail to tickets | **Simulated:** a folder acts as the mailbox | Graph `Mail.ReadWrite` on `SUPPORT_MAILBOX` |
| Teams notifications | **Simulated:** cards captured to files, no webhooks | Incoming webhooks per group (`TEAMS_WEBHOOK_*`) |
| Attachments | Local disk (`.local/storage`), **not virus-scanned** | S3 or Azure Blob, or database storage; scanning per company policy |
| Database | Local PostgreSQL 17 (Docker or portable), `itsm_dev` | Company PostgreSQL on the VM network |
| Network exposure | 127.0.0.1 only | Behind the company reverse proxy with TLS |
| AI features | None. No external AI service is called anywhere. | None |

Nothing in the local demo needs, or contacts, any of these:
- Vercel or Neon
- cloud storage
- Microsoft Graph or Entra
- an Exchange mailbox
- Microsoft Teams
- an AI service
