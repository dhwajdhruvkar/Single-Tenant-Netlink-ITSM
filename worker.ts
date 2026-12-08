// Standalone job worker: `npm run worker`. Runs the same schedules and jobs as the cron endpoint, in a loop, so a long-lived host (company
// server) needs no external scheduler. Needs the same environment as the app (DATABASE_URL etc.); APP_ROLE is informational.
import { writeFile } from "node:fs/promises";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { logger } from "@/platform/logging/logger";
import { runJobsOnce, runnerId } from "@/platform/jobs";
import { runWorker } from "@/platform/workerLoop";
import { checkLocalEnvironment, localOnlySettingsRequested } from "@/platform/localOnly";

const BATCH = 50;
/** The container health check reads this file's modification time: if the loop stops ticking, the worker is reported unhealthy. */
const HEARTBEAT = process.env.WORKER_HEARTBEAT_FILE ?? "/tmp/itsm-worker-heartbeat";
const beat = () => writeFile(HEARTBEAT, String(Date.now())).catch(() => undefined);

async function main() {
  const cfg = loadConfig();
  if (localOnlySettingsRequested(cfg)) {
    const check = checkLocalEnvironment();
    if (!check.ok) throw new Error(`Local demo settings are only allowed on a local machine: ${check.problems.join(", ")}`);
  }
  const owner = runnerId("worker");
  const abort = new AbortController();
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      logger.info("worker stopping", { signal: sig });
      abort.abort();
    });
  }
  logger.info("worker started", { owner, pollMs: cfg.WORKER_POLL_MS });
  await runWorker({
    intervalMs: cfg.WORKER_POLL_MS,
    signal: abort.signal,
    tick: async () => {
      await beat();
      const r = await runJobsOnce({ owner, maxJobs: BATCH, budgetMs: 50_000 });
      if (r.claimed || r.schedulesFired.length) logger.info("worker pass", { ...r });
      return { more: r.claimed >= BATCH }; // a full batch means there is probably more waiting: go again without sleeping
    },
  });
  await prisma.$disconnect();
  logger.info("worker stopped");
}

main().catch((err) => {
  logger.error("worker crashed", { error: err });
  process.exit(1);
});
