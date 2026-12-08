import { defineConfig, devices } from "@playwright/test";

// End-to-end tests drive the production build (`npm run build` first) in a real browser against a disposable local database.
// Sign-in is real Auth.js machinery with no test provider: the fixtures mint the same session cookie Auth.js issues after Entra sign-in,
// for accounts seeded in the test database (docs/planning/TESTING_STRATEGY.md section 2).
export const E2E_PORT = 3210;
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgresql://itsm:itsm@localhost:5432/itsm_e2e_test";
export const E2E_AUTH_SECRET = "e2e-auth-secret-e2e-auth-secret-0123456789";
process.env.E2E_DATABASE_URL = E2E_DATABASE_URL;
process.env.E2E_AUTH_SECRET = E2E_AUTH_SECRET;
process.env.E2E_BASE_URL = `http://localhost:${E2E_PORT}`;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${E2E_PORT}`, trace: "off", ...devices["Desktop Chrome"] },
  webServer: {
    command: `npx tsx tests/e2e/prepare.ts && npx next start -p ${E2E_PORT}`,
    url: `http://localhost:${E2E_PORT}/api/ready`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      DATABASE_URL: E2E_DATABASE_URL, DIRECT_URL: E2E_DATABASE_URL, AUTH_SECRET: E2E_AUTH_SECRET, AUTH_TRUST_HOST: "true",
      APP_ENV: "local", APP_BASE_URL: `http://localhost:${E2E_PORT}`, EMAIL_PROVIDER: "noop", APPROVALS_ENABLED: "true", CHANGES_ENABLED: "true",
      ENTRA_TENANT_ID: "11111111-1111-1111-1111-111111111111", ENTRA_CLIENT_ID: "22222222-2222-2222-2222-222222222222", ENTRA_CLIENT_SECRET: "e2e-not-used",

      // A developer's .env.local (npm run dev) turns on the local demo settings; the production server here must not inherit them.
      AUTH_MODE: "entra", DIRECTORY_PROVIDER: "graph", TEAMS_PROVIDER: "webhook", TEAMS_NOTIFICATIONS_ENABLED: "false", EMAIL_INTAKE_PROVIDER: "graph",
      EMAIL_INTAKE_ENABLED: "false", STORAGE_PROVIDER: "database", DIRECTORY_SYNC_ENABLED: "false",
    },
  },
});
