"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { HeldDTO } from "@/modules/intake/service";
import { btnClass, ghostClass } from "@/ui/admin/useAdminApi";
import { EmployeeSearch } from "@/ui/directory/EmployeeSearch";

const REASON: Record<string, string> = {
  unknown_sender: "No employee has this e-mail address.", ambiguous_sender: "More than one employee has this e-mail address.", sender_unavailable: "The employee is disabled or no longer in the directory.",
  reference_mismatch: "The subject names a ticket that belongs to someone else.",
};

function Card({ m }: { m: HeldDTO }) {
  const router = useRouter();
  const [who, setWho] = useState<{ id: string; displayName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/email-intake/held/${m.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) { router.refresh(); return; }
      const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(json?.error?.message ?? "That did not work.");
    } catch { setError("Network error. Nothing was changed."); } finally { setBusy(false); }
  }

  return (
    <li className="panel" style={{ padding: "1rem 1.1rem" }}>
      <h2 className="section-title" style={{ margin: "0 0 8px" }}>{m.subject}</h2>
      <p className="text-xs text-muted">From {m.fromName ? `${m.fromName} ` : ""}&lt;{m.fromAddress}&gt; · {m.receivedAt.slice(0, 16).replace("T", " ")} UTC</p>
      <p className="mt-1 text-sm text-warning-fg">{REASON[m.reason] ?? "Held for review."}</p>
      {/* plain text only: nothing in an e-mail is interpreted as markup */}
      <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-surface-2 p-2 text-sm">{m.text}</pre>
      {error ? <p role="alert" className="mt-2 text-sm text-danger-fg">{error}</p> : null}
      <div className="mt-3">
        <p className="text-sm font-medium">Create a ticket for…</p>
        {who ? (
          <p className="mt-1 text-sm">{who.displayName} <button type="button" className="text-xs font-medium text-link hover:underline" onClick={() => setWho(null)}>change</button></p>
        ) : (
          <div className="mt-1 max-w-sm"><EmployeeSearch onSelect={(e) => setWho({ id: e.id, displayName: e.displayName })} /></div>
        )}
        <div className="mt-2 flex gap-2">
          <button type="button" className={btnClass} disabled={busy || !who} onClick={() => who && send({ action: "create", requesterEmployeeId: who.id })}>Create ticket</button>
          <button type="button" className={ghostClass} disabled={busy} onClick={() => send({ action: "dismiss" })}>Dismiss</button>
        </div>
      </div>
    </li>
  );
}

export function HeldMail({ items }: { items: HeldDTO[] }) {
  if (items.length === 0) return <p className="text-sm text-muted">No e-mails are waiting.</p>;
  return <ul className="space-y-3">{items.map((m) => <Card key={m.id} m={m} />)}</ul>;
}
