# Running the project on your own computer (Windows)

`npm run dev` is the only command you need. It runs a complete, self-contained demonstration of Netlink ITSM:
- **Synthetic data:** fictional people and tickets only.
- **Sandboxed integrations:** no mail, Teams, Graph or cloud service is contacted.
- **This computer only:** everything listens on 127.0.0.1.

## 1. Install once
| Tool | Version | Notes |
|---|---|---|
| Git for Windows | any recent | |
| Node.js | **22 or newer** | https://nodejs.org, or nvm-windows (`nvm install 22`). The `.nvmrc` file says 22. |
| Docker Desktop | optional | If it is running, the database runs in a container. Without it, `npm run dev` uses a portable PostgreSQL 17 (see §6). |

## 2. Get the code
```powershell
git clone https://github.com/dhwajdhruvkar/Single-Tenant-Netlink-ITSM.git F:\ITSM-Netlink
cd F:\ITSM-Netlink
npm install
```

## 3. Start it
```powershell
npm run dev
```
Open **http://localhost:3000**. Press Ctrl+C to stop everything. What `npm run dev` does:

1. **`.env.local`:** the first time, it creates the file with random `AUTH_SECRET`, `CRON_SECRET` and `DEMO_LOGIN_PASSWORD`. It never overwrites or edits an existing file, and never prints a secret. If your file lacks a setting, it tells you which one; rename the file to get a complete new one.
2. **Database safety check:** it refuses to go on unless `DATABASE_URL` is the database `itsm_dev` on localhost.
3. **Database:** it starts the database, in this order of preference:
   1. one already listening on 127.0.0.1:5432;
   2. Docker (`docker compose up -d postgres`; the port is bound to loopback only);
   3. a portable PostgreSQL 17 in `.local/postgres`, listening on 127.0.0.1 only.
4. **Schema and data:** it generates the Prisma client if needed, applies migrations, then loads reference data and the synthetic demo data. Both loads are idempotent.
5. **Servers:** it starts the web app (`next dev -H 127.0.0.1`) and the background worker. Their output is prefixed `[web]` and `[worker]`.

## 4. Sign in
- **Choose a persona:** Employee, Submitter, Agent, Manager or Admin.
- **Password:** the value of `DEMO_LOGIN_PASSWORD` in `.env.local`. It is shared by all personas and generated on your machine.

What each persona is for: [`docs/demo/local-demo.md`](../demo/local-demo.md).

**Microsoft sign-in instead:** set `AUTH_MODE=entra` and the `ENTRA_*` values in `.env.local` (`docs/setup/entra-dev.md`). Staging and production always use Microsoft sign-in. There, demo sign-in is refused at start-up, by configuration validation and on every request.

## 5. Other commands
| Command | What it does |
|---|---|
| `npm run setup:local` | Steps 1–4 only, then exits. |
| `npm run dev -- --no-worker` | Web app without the background worker. |
| `npm run dev:web` | Plain `next dev`. You start the database and worker yourself. |
| `npm run db:seed:demo` | Loads the demo data. Does nothing if it is already loaded. |
| `npm run demo:mail` | Puts a test e-mail in the sandboxed support inbox. It becomes a ticket within a few minutes. |
| `npm run typecheck && npm run lint && npm test` | Checks that need no database. |
| `npm run test:integration` | Uses the database `itsm_test` on 127.0.0.1 only. |
| `npm run build && npm run test:e2e` | Browser tests. Run `npx playwright install chromium` once first. |

## 6. The portable database (no Docker)
- **Origin:** the binaries come from the npm package `@embedded-postgres/windows-x64`, version `17.12.0-beta.19`. This is a community packaging of the official PostgreSQL 17.x build, pinned exactly in `package.json`.
- **Data:** stored in `.local/postgres/data` (git ignores it). The log is `.local/postgres/postgres.log`.
- **Access:** it listens on 127.0.0.1 only, with user `itsm` and password `itsm`. Only local programs can connect, and the database holds synthetic data only.
- **Start from scratch:** stop `npm run dev`, then delete the `.local\postgres` folder.
- **PostgreSQL already installed on 5432?** `npm run dev` simply uses it. It needs user `itsm` with password `itsm`, and the databases `itsm_dev` and `itsm_test`.

## 7. Things that bite on Windows
- **Ports:** 3000 (web) and 5432 (database) must be free. `npm run dev` tells you if 3000 is taken.
- **Line endings:** `.gitattributes` forces LF. If a container reports `exec format error`, run `git add --renormalize .` and check the file out again.
- **Paths:** keep the project path short and without spaces. `F:\ITSM-Netlink` is fine.
- **Administrator terminals:** PostgreSQL refuses to start from an *elevated* (Administrator) terminal. Use a normal one.
- **Cloud databases:** never point this project at one from your laptop. Neon project `wild-mouse-14431497` and the original Vercel project are off limits.

## 8. Keeping it in sync
- Work on a branch, commit, and push to GitHub.
- Never commit `.env.local`, `.local/` or any populated env file. Git ignores them.
