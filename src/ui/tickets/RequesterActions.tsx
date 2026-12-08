"use client";

import { useState } from "react";
import { useTicketMutation } from "./useTicketMutation";

/** What an employee can do with their own ticket. The server decides which of these are offered (`actions.statuses`) and re-checks them. */
export function RequesterActions({ reference, version, statuses, refresh }: { reference: string; version: number; statuses: string[]; refresh?: () => void }) {
  const { run, busy, error } = useTicketMutation(reference, version, refresh);
  const [confirmCancel, setConfirmCancel] = useState(false);
  if (statuses.length === 0) return null;
  const go = (to: string, extra: Record<string, unknown> = {}) => run("/status", "POST", { to, ...extra });
  const btn = "btn btn-ghost";

  return (
    <div className="panel flex flex-wrap items-center gap-2" style={{ padding: "1.1rem 1.2rem" }} role="group" aria-label="Ticket actions">
      <h2 className="label w-full" style={{ margin: "0 0 2px" }}>Your request</h2>
      {error ? <p role="alert" className="w-full rounded border border-danger-border bg-danger-bg p-2 text-sm text-danger-fg">{error.message}</p> : null}
      {statuses.includes("closed") ? <button type="button" className={btn} disabled={busy} onClick={() => go("closed")}>Confirm it is resolved</button> : null}
      {statuses.includes("in_progress") ? <button type="button" className={btn} disabled={busy} onClick={() => go("in_progress")}>Reopen, it is not fixed</button> : null}
      {statuses.includes("cancelled") ? (
        confirmCancel ? (
          <>
            <span className="text-sm">Cancel this ticket?</span>
            <button type="button" className={btn} disabled={busy} onClick={() => go("cancelled")}>Yes, cancel it</button>
            <button type="button" className={btn} onClick={() => setConfirmCancel(false)}>No</button>
          </>
        ) : (
          <button type="button" className={btn} onClick={() => setConfirmCancel(true)}>Cancel ticket</button>
        )
      ) : null}
    </div>
  );
}
