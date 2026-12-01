"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

/** One change-management call: shows the server's message (including field messages and the stale-version hint) and refreshes the page on success. */
export function useChangeApi() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function call(url: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body?: unknown): Promise<{ ok: boolean; data?: Record<string, unknown> }> {
    if (inFlight.current) return { ok: false };
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown>; error?: { code?: string; message?: string; details?: { issues?: { path: string; message: string }[]; missing?: string[] } } } | null;
      if (res.ok) { router.refresh(); return { ok: true, data: json?.data }; }
      const e = json?.error;
      const issue = e?.details?.issues?.[0];
      setError(e?.code === "STALE_VERSION" ? "Someone else changed this change request. Reload the page and try again." : issue ? `${issue.path || "request"}: ${issue.message}` : (e?.message ?? "That did not work."));
      return { ok: false };
    } catch {
      setError("Network error. Nothing was changed.");
      return { ok: false };
    } finally { inFlight.current = false; setBusy(false); }
  }
  return { call, busy, error, setError };
}
