# Deploying to the company VM (own PostgreSQL, Microsoft sign-in)

Step-by-step companion to `company-server.md`. The web interface and the API are **one application**: the `web` service serves both, and `worker` runs the background jobs. There is no separate frontend upload.

**Status: not yet run on a real VM.** `[OPEN]` assumption: the VM runs **Linux with Docker Engine and Compose 2.24 or newer**. If it runs Windows or Docker is not allowed, stop here: that needs a different run method.

## 1. Ask for these first
**Manager / server team**
- VM operating system; may we install Docker? How do we get access (SSH)?
- PostgreSQL version (**17 expected**); on this VM or another server? TLS required?
- A new, empty database, and the two roles in section 2. Who takes backups, and how often?
- A hostname (for example `itsm.<company-domain>`) with DNS, and a TLS certificate and key for it. Is there already a company reverse proxy?
- Outbound HTTPS to `login.microsoftonline.com` and `graph.microsoft.com`. Access to Docker image and npm registries to build on the VM (or a way to copy images to it).

**Company IT (Microsoft Entra)**: a **single-tenant** app registration for production:
- Web redirect URI, exactly: `https://<itsm-hostname>/api/auth/callback/microsoft-entra-id`. Implicit grant and public client flows off.
- Delegated permissions `openid`, `profile`, `email`, `User.Read`, with consent.
- ID token carries `oid`, `tid`, `preferred_username`, `email` (optional claim) and `roles`.
- App roles `ITSM.Agent`, `ITSM.Manager`, `ITSM.Admin`, optional `ITSM.Submitter`; assign at least one real administrator. "Assignment required" = Yes is recommended.
- Send back the tenant id, application (client) id and a client secret **through a secure channel**, and note the secret's expiry date.

## 2. Database (run by the database administrator, once)
Replace the placeholders; do not save real passwords in a file in this repository.
```sql
CREATE ROLE itsm_migrator LOGIN PASSWORD '<migrator-password>';   -- owns the schema; used only for updates
CREATE ROLE itsm_app      LOGIN PASSWORD '<app-password>';        -- used by the running application
CREATE DATABASE <db-name> OWNER itsm_migrator;
\connect <db-name>
ALTER SCHEMA public OWNER TO itsm_migrator;
GRANT CONNECT ON DATABASE <db-name> TO itsm_app;
ALTER DATABASE <db-name> SET timezone = 'UTC';
```
The application stores and compares times as UTC whatever this setting is. Setting it anyway keeps hand-run SQL and reporting tools consistent.
The database must be new and empty. The application refuses one that holds another application's tables.

If PostgreSQL is on the same VM, the containers connect from Docker's network, not from `localhost`: PostgreSQL must listen on an address they can reach (`listen_addresses`) and `pg_hba.conf` must allow the Docker subnet for these two roles. Do not open port 5432 beyond that.

If only **one** database user can be provided, the application still runs (put it in both env files and skip the grants), but the audit trail is then not protected against change by the application. Get that accepted in writing.

## 3. First installation (on the VM)
```bash
git clone --branch main https://github.com/dhwajdhruvkar/Single-Tenant-Netlink-ITSM.git itsm && cd itsm
cp docker/production.env.example .env.production
cp docker/migrate.env.example .env.migrate
chmod 600 .env.production .env.migrate
# fill in both files, then:
docker build -t netlink-itsm:latest .
docker build --target migrate -t netlink-itsm-migrate:latest .
C="docker compose -f docker-compose.prod.example.yml"
$C --profile migrate run --rm migrate                                   # creates the tables
$C --profile migrate run --rm migrate npx tsx prisma/seed-reference.ts  # Service Desk group, one category, PLACEHOLDER SLA targets; no people
```
Apply the least-privilege grants as the owner, then check them as the runtime role (from a container on the VM, `<db-host>` is the same as in the env files):
```bash
P="docker run --rm -i --add-host host.docker.internal:host-gateway postgres:17 psql"
$P "postgresql://itsm_migrator@<db-host>:5432/<db-name>" -W -v ON_ERROR_STOP=1 < prisma/ops/app_role_grants.sql
$P "postgresql://itsm_app@<db-host>:5432/<db-name>" -W < prisma/ops/verify_app_role.sql   # the "must fail" block must all say permission denied
```
`-W` with piped input may not be able to prompt; if so, pass the password in `PGPASSWORD` from the shell without saving it.

## 4. HTTPS and start
With the bundled proxy (skip if the company has its own, and point it at `127.0.0.1:3000`; see `company-server.md` section 4):
```bash
cp docker/Caddyfile.example docker/Caddyfile      # set the hostname
mkdir -p certs                                    # put itsm.crt (full chain) and itsm.key here
$C --profile proxy up -d web worker proxy
```
Without it: `$C up -d web worker`.

## 5. Check it works
1. `curl -fsS https://<itsm-hostname>/api/ready` succeeds and `$C ps` shows web and worker healthy.
2. Sign in as the assigned administrator; the admin screens open.
3. Run `docs/testing/entra-checklist.md` with one test person per role, including the redirect under the production Content-Security-Policy.
4. Raise a test ticket with an attachment and download it again.
5. IT enters the real SLA targets, calendars, holidays, categories and groups, replacing the placeholders.

Then work through `go-live-checklist.md`. Backups and a restore drill (`disaster-recovery.md`) come before real use.

## 6. Updating to a new release
Take a database backup first. Then `git pull`, build both images, run the `migrate` job, re-run `app_role_grants.sql`, and `$C up -d web worker`.
