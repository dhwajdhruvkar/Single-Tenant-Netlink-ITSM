# Running the project on your own computer (Windows)

This moves the project from the cloud workspace to a normal local folder such as `F:\ITSM-Netlink`. **Everything that matters is in Git**: you do not copy files out of the cloud workspace, you clone the repository. Nothing in the cloud workspace's database is worth moving (it only ever held synthetic test data).

## 1. Install once
| Tool | Version | Notes |
|---|---|---|
| Git for Windows | any recent | |
| Node.js | **22 or newer** | https://nodejs.org, or nvm-windows (`nvm install 22`); the project's `.nvmrc` says 22 |
| Docker Desktop | recent, WSL 2 backend | provides the local PostgreSQL; must be **running** |
| A code editor | | VS Code recommended |

## 2. Get the code
```bash
git clone https://github.com/dhwajdhruvkar/Single-Tenant-Netlink-ITSM.git F:\ITSM-Netlink
cd F:\ITSM-Netlink
git checkout main
```
Already cloned there? `git status` (look for your own uncommitted edits first), then `git pull origin main`.

## 3. One command to set everything up
```bash
npm run setup:local
```
(or `node scripts/setup-local.mjs`). It is safe to run again. It will:
1. check Node and Docker;
2. create `.env.local` from `.env.example` and **generate `AUTH_SECRET` and `CRON_SECRET` on your machine** (never overwrites an existing file; the file is git-ignored);
3. start the local PostgreSQL container (databases `itsm_dev` and `itsm_test`);
4. install the dependencies (`npm ci`; if your npm crashes it retries with npm 11, which the lockfile was made with);
5. generate the Prisma client, apply the database migrations, and load the reference data (a "Service Desk" group, categories and **placeholder** SLA targets; no people and no demo data).

It refuses to touch any database that is not `itsm_dev` on `localhost`.

## 4. Sign-in: Microsoft Entra only
There is **deliberately no local password, demo or self-registration login**. To sign in you need an Entra "dev" app registration from your IT team (`docs/setup/entra-dev.md`): put its `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID` and `ENTRA_CLIENT_SECRET` in `.env.local`, with the redirect URI `http://localhost:3000/api/auth/callback/microsoft-entra-id`, and assign the test people the app roles (`ITSM.Agent`, `ITSM.Manager`, `ITSM.Admin`). Until then the app starts and all pages work up to the sign-in screen, and the automated tests (which do not use Entra) all run.

Your first administrator comes from the Entra `ITSM.Admin` role at first sign-in. If that is not possible yet, sign in once (to create your account), then use the audited break-glass script with your Entra object id: `docs/ops/break-glass-admin.md`.

## 5. Daily use
```bash
docker compose up -d postgres        # if Docker was restarted
npm run dev                          # http://localhost:3000
npm run worker                       # second terminal: notifications, SLA sweeps, auto-close, email, intake
```
Checks: `npm run typecheck && npm run lint && npm test` (no database needed). `npm run test:integration` uses the local Docker database `itsm_test` and **refuses any other database**. Browser tests: `npx playwright install chromium` once, then `npm run build && npm run test:e2e`.

## 6. Optional features (all off by default)
Set in `.env.local`, then restart. Each is documented with its defaults in `docs/modules/`:
`APPROVALS_ENABLED`, `CHANGES_ENABLED`, `EMAIL_INTAKE_ENABLED` (needs Graph), `TEAMS_NOTIFICATIONS_ENABLED`, `EMAIL_PROVIDER=graph` (needs Graph). Attachments are stored in the local database by default.

## 7. Things that bite on Windows
- **Line endings:** `.gitattributes` forces LF for every file (`* text=auto eol=lf`), so a Windows checkout does not break shell scripts or the Docker entrypoint. If you ever see `exec format error` or `bad interpreter` from a container, a file was checked out with CRLF anyway: run `git add --renormalize .` and re-checkout it.
- **Paths:** keep the project path short and without spaces (`F:\ITSM-Netlink` is fine). Run commands in PowerShell, Git Bash or the VS Code terminal.
- **Ports:** `3000` (web) and `5432` (Postgres) must be free. If a local PostgreSQL service already uses 5432, stop it or change the port mapping in `docker-compose.yml` **and** `.env.local`.
- **Never** point this project at a cloud database from your laptop. The Neon project `wild-mouse-14431497` and the original Vercel project are off limits; Phases 12 and 13 (new cloud resources) need the owner's written approval.

## 8. Keeping it in sync
Work on a branch (`phase/<nn>-<slug>` or a short feature branch), commit, and push to GitHub; pull on whichever machine or cloud workspace you use next. Never commit `.env.local` or any populated env file.
