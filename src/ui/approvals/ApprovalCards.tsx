"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ApprovalDTO } from "@/modules/approvals/service";
import { btnClass, ghostClass, inputClass } from "@/ui/admin/useAdminApi";

const when = (iso: string) => iso.replace("T", " ").slice(0, 16) + " UTC";

function Card({ a }: { a: ApprovalDTO }) {
  const router = useRouter();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = a.state === "pending";

  async function decide(decision: "approved" | "rejected") {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/approvals/${a.id}/decide`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision, ...(comment.trim() ? { comment: comment.trim() } : {}) }) });
      if (res.ok) { router.refresh(); return; }
      const json = (await res.json().catch(() => null)) as { error?: { message?: string; details?: { issues?: { message: string }[] } } } | null;
      setError(json?.error?.details?.issues?.[0]?.message ?? json?.error?.message ?? "That did not work.");
    } catch {
      setError("Network error. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-md border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="font-semibold">{a.ticket.reference}: {a.ticket.subject}</h2>
        <span className="text-xs text-gray-600">{a.ticket.priority.toUpperCase()} · from {a.ticket.requesterName}{a.ticket.requesterDepartment ? `, ${a.ticket.requesterDepartment}` : ""} · asked {when(a.createdAt)}</span>
      </div>
      {/* plain text: React escapes it and whitespace is kept */}
      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-gray-800">{a.ticket.description}</p>
      {pending ? (
        <div className="mt-3">
          {error ? <p role="alert" className="mb-2 text-sm text-red-700">{error}</p> : null}
          <label htmlFor={`c-${a.id}`} className="block text-sm font-medium">Comment <span className="font-normal text-gray-600">(required if you reject)</span></label>
          <textarea id={`c-${a.id}`} className={`${inputClass} min-h-16`} value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <button type="button" className={btnClass} disabled={busy} onClick={() => decide("approved")}>Approve</button>
            <button type="button" className={ghostClass} disabled={busy} onClick={() => decide("rejected")}>Reject</button>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-sm text-gray-700">{a.state === "approved" ? "You approved this" : a.state === "rejected" ? "You rejected this" : "Withdrawn"}{a.decidedAt ? ` on ${when(a.decidedAt)}` : ""}.{a.comment ? ` "${a.comment}"` : ""}</p>
      )}
    </li>
  );
}

export function ApprovalCards({ approvals }: { approvals: ApprovalDTO[] }) {
  if (approvals.length === 0) return <p className="text-sm text-gray-600">Nothing is waiting for your approval.</p>;
  return <ul className="space-y-3">{approvals.map((a) => <Card key={a.id} a={a} />)}</ul>;
}
