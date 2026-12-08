# Netlink ITSM

Single-company IT service management application (Next.js, TypeScript, Postgres, Microsoft Entra sign-in).

Planning package: [`docs/planning/`](docs/planning/00_README_HANDOFF.md). Implementation proceeds in phases; see
`docs/planning/IMPLEMENTATION_ROADMAP.md`.

## Run it on your own computer: `npm run dev`

Requirements: **Node 22+**. Docker Desktop is optional: without it, `npm run dev` uses a portable PostgreSQL 17 kept in `.local/postgres`.

```powershell
npm install
npm run dev        # then open http://localhost:3000
```

The first run creates `.env.local` with fresh random secrets. It never overwrites an existing file and never prints a secret. It then:
1. starts the local database;
2. applies migrations;
3. loads reference data and **synthetic** demo data;
4. starts the web app (listening on 127.0.0.1 only) and the background worker.

Ctrl+C stops everything.

- **Sign-in on your machine:** pick a demo persona (Employee, Submitter, Agent, Manager or Admin). The password is `DEMO_LOGIN_PASSWORD` in `.env.local`.
- **Sign-in everywhere else:** demo sign-in exists only when `AUTH_MODE=demo` *and* every local-only check passes (`APP_ENV=local`, loopback, the local `itsm_dev` database, no hosting platform). Staging and production use **Microsoft Entra ID only**.
- **Sandboxed integrations:** mail, Teams, the directory and the support mailbox are sandboxed. Nothing leaves the machine; captured messages are at `/admin/local-demo`.

| Guide | What it covers |
|---|---|
| [`docs/setup/local-windows.md`](docs/setup/local-windows.md) | Installing and running on Windows, and troubleshooting |
| [`docs/demo/local-demo.md`](docs/demo/local-demo.md) | The demo personas and a checklist for each role |
| [`docs/demo/feature-availability.md`](docs/demo/feature-availability.md) | What is real and what is simulated locally |
| [`docs/ops/local-architecture.md`](docs/ops/local-architecture.md) | How the local mode is built and guarded |
| [`docs/ops/vm-deployment.md`](docs/ops/vm-deployment.md) | Company VM deployment: Microsoft sign-in, company PostgreSQL |

Other commands:
- `npm run dev:web`: plain `next dev`.
- `npm run setup:local`: prepare only, then exit.
- `npm run db:seed:demo`: load the demo data again. It is idempotent.
- `npm run demo:mail`: drop a test e-mail into the sandboxed support inbox.

Checks: `npm run typecheck && npm run lint && npm test`. `npm run test:integration` needs the local database `itsm_test`, and refuses any other database. Browser tests: `npm run build && npm run test:e2e`.

There is intentionally no `db:push` or `db:reset` script.

## Repository settings (owner action)

Enable branch protection on `main`: require a pull request, require the CI check, disallow force pushes.
