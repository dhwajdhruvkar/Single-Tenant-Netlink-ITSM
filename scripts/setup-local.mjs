// One-command local setup for development (Windows, macOS or Linux):   node scripts/setup-local.mjs   (or: npm run setup:local)
//
// Does, in order, and skips whatever is already done (safe to run again):
//   1. checks Node 22+ and Docker;  2. creates .env.local from .env.example and generates AUTH_SECRET and CRON_SECRET (never overwrites an existing file);
//   3. starts the LOCAL Postgres container and waits for it;  4. installs dependencies;  5. generates the Prisma client;
//   6. applies the migrations to the local database and loads the reference data (no people, no demo data).
// It only ever targets the local Docker database named in .env.local (host localhost, database itsm_dev) and refuses anything else.
// Options: --skip-install  --skip-db
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const win = process.platform === "win32";
const say = (m) => console.log(m);
const step = (n, m) => say(`\n[${n}] ${m}`);
const die = (m) => { console.error(`\nsetup-local: ${m}`); process.exit(1); };

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { cwd: root, stdio: opts.quiet ? "pipe" : "inherit", shell: win, encoding: "utf8", env: { ...process.env, ...(opts.env ?? {}) } });
  return r;
}
const ok = (cmd, cmdArgs) => run(cmd, cmdArgs, { quiet: true }).status === 0;

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

// 1. prerequisites
step(1, "Checking prerequisites");
const major = Number(process.versions.node.split(".")[0]);
if (major < 22) die(`Node 22 or newer is required (this is ${process.versions.node}). Install it from https://nodejs.org or with nvm (.nvmrc says 22).`);
say(`  Node ${process.versions.node}: ok`);
if (!args.has("--skip-db")) {
  if (!ok("docker", ["info"])) die("Docker is not running. Start Docker Desktop and run this again (or pass --skip-db if you use your own local Postgres).");
  say("  Docker: ok");
}

// 2. environment file
step(2, "Environment file (.env.local)");
const envPath = join(root, ".env.local");
if (existsSync(envPath)) {
  say("  .env.local already exists: left as it is.");
} else {
  const secret = () => randomBytes(36).toString("base64url");
  const extra = [
    "", "# --- added by scripts/setup-local.mjs (random values generated on this machine; never commit this file) ---",
    `AUTH_SECRET=${secret()}`, `CRON_SECRET=${secret()}`, "AUTH_TRUST_HOST=true",
    "",
    "# Sign-in is Microsoft Entra ONLY (there is deliberately no local password or demo login). Fill these from your Entra dev app registration:",
    "# see docs/setup/entra-dev.md. The app starts without them, but nobody can sign in until they are set.",
    "# ENTRA_TENANT_ID=", "# ENTRA_CLIENT_ID=", "# ENTRA_CLIENT_SECRET=", "",
  ].join("\n");
  writeFileSync(envPath, readFileSync(join(root, ".env.example"), "utf8").replace(/\s*$/, "\n") + extra, { mode: 0o600 });
  say("  Created .env.local (generated AUTH_SECRET and CRON_SECRET).");
}
const env = parseEnv(readFileSync(envPath, "utf8"));

// the database must be the local development one
const dbUrl = env.DATABASE_URL ?? "";
let db;
try { db = new URL(dbUrl); } catch { die("DATABASE_URL in .env.local is missing or not a URL."); }
if (!["localhost", "127.0.0.1"].includes(db.hostname)) die(`DATABASE_URL points at "${db.hostname}". This script only sets up a LOCAL database (localhost). Nothing was changed.`);
if (db.pathname.slice(1) !== "itsm_dev") die(`DATABASE_URL names the database "${db.pathname.slice(1)}"; this script only prepares itsm_dev. Nothing was changed.`);
const dbEnv = { DATABASE_URL: env.DATABASE_URL, DIRECT_URL: env.DIRECT_URL ?? env.DATABASE_URL };

// 3. database container
if (!args.has("--skip-db")) {
  step(3, "Local Postgres (Docker)");
  if (run("docker", ["compose", "up", "-d", "postgres"]).status !== 0) die("could not start the Postgres container (docker compose up -d postgres failed).");
  say("  Waiting for it to accept connections...");
  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) {
    ready = ok("docker", ["compose", "exec", "-T", "postgres", "pg_isready", "-U", "itsm", "-d", "itsm_dev"]);
    if (!ready) spawnSync(process.execPath, ["-e", "setTimeout(()=>{},1500)"]);
  }
  if (!ready) die("Postgres did not become ready. Look at: docker compose logs postgres");
  say("  Postgres is ready (databases itsm_dev and itsm_test).");
}

// 4. dependencies
if (!args.has("--skip-install")) {
  step(4, "Installing dependencies");
  if (existsSync(join(root, "node_modules", "next"))) say("  node_modules already present: skipped (delete it to reinstall).");
  else if (run("npm", ["ci", "--ignore-scripts"]).status !== 0) {
    say("  npm ci failed; retrying with npm 11 (the lockfile was generated with it; older npm can crash on some peer dependencies)...");
    if (run("npx", ["-y", "npm@11", "ci", "--ignore-scripts"]).status !== 0) die("dependency installation failed.");
  }
}

// 5-6. prisma, migrations, reference data
if (!args.has("--skip-db")) {
  step(5, "Prisma client");
  if (run("npx", ["prisma", "generate"], { env: dbEnv }).status !== 0) die("prisma generate failed.");
  step(6, "Database: migrations and reference data");
  if (run("npx", ["prisma", "migrate", "deploy"], { env: dbEnv }).status !== 0) die("prisma migrate deploy failed.");
  if (run("npx", ["tsx", "prisma/seed-reference.ts"], { env: dbEnv }).status !== 0) die("loading reference data failed.");
}

say(`
Done. Next:
  1. Fill ENTRA_TENANT_ID / ENTRA_CLIENT_ID / ENTRA_CLIENT_SECRET in .env.local (docs/setup/entra-dev.md), then restart.
  2. npm run dev            the web app at http://localhost:3000
  3. npm run worker         (second terminal) background jobs: notifications, SLA sweeps, email
  4. npm run typecheck && npm run lint && npm test              checks that need no database
     npm run test:integration                                    needs the local Docker Postgres (database itsm_test)
Guide: docs/setup/local-windows.md`);
