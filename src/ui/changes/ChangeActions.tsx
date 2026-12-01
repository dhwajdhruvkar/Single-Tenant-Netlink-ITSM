"use client";

import { useState } from "react";
import { btnClass, ghostClass, inputClass } from "@/ui/admin/useAdminApi";
import { useChangeApi } from "./changeApi";

const MOVE_LABEL: Record<string, string> = { submitted: "Submit for approval", draft: "Back to draft", scheduled: "Mark as scheduled", implementing: "Start implementing", completed: "Mark completed", failed: "Mark failed", closed: "Close", cancelled: "Cancel change" };

export function ChangeActions({ reference, version, moves, myPendingApprovalId, canLink, tickets }: { reference: string; version: number; moves: string[]; myPendingApprovalId: string | null; canLink: boolean; tickets: { reference: string; subject: string }[] }) {
  const { call, busy, error } = useChangeApi();
  const [comment, setComment] = useState("");
  const [ticketRef, setTicketRef] = useState("");

  return (
    <section aria-label="Actions" className="space-y-4">
      {error ? <p role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800">{error}</p> : null}
      {myPendingApprovalId ? (
        <div className="rounded-md border border-blue-200 bg-blue-50 p-3">
          <h2 className="font-semibold">Your vote</h2>
          <label htmlFor="vote-comment" className="mt-1 block text-sm">Comment <span className="text-gray-600">(required if you reject)</span></label>
          <textarea id="vote-comment" className={`${inputClass} min-h-16`} value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <button type="button" className={btnClass} disabled={busy} onClick={() => call(`/api/changes/${reference}/decide`, "POST", { decision: "approved", ...(comment.trim() ? { comment: comment.trim() } : {}) })}>Approve</button>
            <button type="button" className={ghostClass} disabled={busy} onClick={() => call(`/api/changes/${reference}/decide`, "POST", { decision: "rejected", ...(comment.trim() ? { comment: comment.trim() } : {}) })}>Reject</button>
          </div>
        </div>
      ) : null}
      {moves.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Move this change along">
          {moves.map((m) => <button key={m} type="button" className={m === "cancelled" ? ghostClass : btnClass} disabled={busy} onClick={() => call(`/api/changes/${reference}/transition`, "POST", { version, to: m })}>{MOVE_LABEL[m] ?? m}</button>)}
        </div>
      ) : null}
      {canLink ? (
        <div>
          <h2 className="text-sm font-semibold">Linked tickets</h2>
          <ul className="mt-1 space-y-1 text-sm">
            {tickets.map((t) => (
              <li key={t.reference} className="flex items-center gap-2"><span>{t.reference}: {t.subject}</span><button type="button" className="text-xs text-blue-700 underline" disabled={busy} aria-label={`Unlink ${t.reference}`} onClick={() => call(`/api/changes/${reference}/tickets?ticketReference=${t.reference}`, "DELETE")}>Unlink</button></li>
            ))}
            {tickets.length === 0 ? <li className="text-gray-600">No tickets linked.</li> : null}
          </ul>
          <form className="mt-2 flex items-end gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await call(`/api/changes/${reference}/tickets`, "POST", { ticketReference: ticketRef.trim().toUpperCase() }); if (r.ok) setTicketRef(""); }}>
            <div><label htmlFor="link-ticket" className="block text-xs text-gray-600">Ticket reference</label><input id="link-ticket" className={`${inputClass} w-40`} value={ticketRef} placeholder="INC0000042" maxLength={10} onChange={(e) => setTicketRef(e.target.value)} /></div>
            <button type="submit" className={ghostClass} disabled={busy || !/^[A-Za-z]{3}\d{7}$/.test(ticketRef.trim())}>Link ticket</button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
