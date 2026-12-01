import { logger } from "@/platform/logging/logger";

export interface WorkerOptions {
  intervalMs: number;
  /**
   * One unit of work. Errors are logged and the loop carries on. Return `{ more: true }` when the pass used its whole batch: the worker then
   * runs the next pass straight away instead of sleeping, so a backlog drains at full speed and an idle queue costs one cheap poll per interval.
   */
  tick: () => Promise<unknown>;
  signal: AbortSignal;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const abortableSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });

/**
 * The worker's main loop: run a tick, wait, repeat (no wait while ticks report `more`). Aborting the signal (SIGTERM) wakes the wait
 * immediately but lets a tick that is already running finish, so a deploy never kills a job half-way through.
 */
export async function runWorker(opts: WorkerOptions): Promise<void> {
  const sleep = opts.sleep ?? abortableSleep;
  while (!opts.signal.aborted) {
    let more = false;
    try {
      const r = await opts.tick();
      more = typeof r === "object" && r !== null && (r as { more?: unknown }).more === true;
    } catch (err) {
      logger.error("worker tick failed", { error: err });
    }
    if (opts.signal.aborted) break;
    if (more) continue;
    await sleep(opts.intervalMs, opts.signal);
  }
}
