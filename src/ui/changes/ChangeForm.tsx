"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btnClass, inputClass } from "@/ui/admin/useAdminApi";
import { useChangeApi } from "./changeApi";

export interface ChangeFormValues { type: string; risk: string; impact: string; title: string; description: string; implementationPlan: string; backoutPlan: string; testPlan: string; plannedStart: string; plannedEnd: string }
export const EMPTY_CHANGE: ChangeFormValues = { type: "normal", risk: "medium", impact: "medium", title: "", description: "", implementationPlan: "", backoutPlan: "", testPlan: "", plannedStart: "", plannedEnd: "" };

const toIso = (local: string) => (local ? `${local}:00Z` : null); // the form is in UTC
const nullable = (s: string) => (s.trim() ? s : null);

/** Create a change (reference omitted) or edit a draft (reference and version given). All times are UTC. */
export function ChangeForm({ reference, version, initial = EMPTY_CHANGE }: { reference?: string; version?: number; initial?: ChangeFormValues }) {
  const router = useRouter();
  const { call, busy, error } = useChangeApi();
  const [v, setV] = useState(initial);
  const set = (p: Partial<ChangeFormValues>) => setV((x) => ({ ...x, ...p }));
  const sel = inputClass;

  async function save() {
    const body = { type: v.type, risk: v.risk, impact: v.impact, title: v.title, description: v.description, implementationPlan: nullable(v.implementationPlan), backoutPlan: nullable(v.backoutPlan), testPlan: nullable(v.testPlan), plannedStart: toIso(v.plannedStart), plannedEnd: toIso(v.plannedEnd) };
    if (!reference) {
      const r = await call("/api/changes", "POST", body);
      if (r.ok && r.data) router.push(`/desk/changes/${String(r.data.reference)}`);
    } else {
      await call(`/api/changes/${reference}`, "PATCH", { version, ...body });
    }
  }

  return (
    <form className="max-w-3xl" aria-label={reference ? "Edit change" : "New change"} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {error ? <p role="alert" className="mb-3 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800">{error}</p> : null}
      <div className="flex flex-wrap gap-4">
        <div><label htmlFor="ch-type" className="block text-sm font-medium">Type</label><select id="ch-type" className={sel} value={v.type} onChange={(e) => set({ type: e.target.value })}><option value="standard">Standard (pre-approved)</option><option value="normal">Normal (CAB decides)</option><option value="emergency">Emergency</option></select></div>
        <div><label htmlFor="ch-risk" className="block text-sm font-medium">Risk</label><select id="ch-risk" className={sel} value={v.risk} onChange={(e) => set({ risk: e.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></div>
        <div><label htmlFor="ch-impact" className="block text-sm font-medium">Impact</label><select id="ch-impact" className={sel} value={v.impact} onChange={(e) => set({ impact: e.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></div>
      </div>
      <label htmlFor="ch-title" className="mt-3 block text-sm font-medium">Title</label>
      <input id="ch-title" className={inputClass} value={v.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
      <label htmlFor="ch-desc" className="mt-3 block text-sm font-medium">What is changing and why</label>
      <textarea id="ch-desc" className={`${inputClass} min-h-28`} value={v.description} maxLength={20000} onChange={(e) => set({ description: e.target.value })} />
      <label htmlFor="ch-impl" className="mt-3 block text-sm font-medium">Implementation plan <span className="font-normal text-gray-600">(required for normal and emergency)</span></label>
      <textarea id="ch-impl" className={`${inputClass} min-h-24`} value={v.implementationPlan} maxLength={20000} onChange={(e) => set({ implementationPlan: e.target.value })} />
      <label htmlFor="ch-back" className="mt-3 block text-sm font-medium">Back-out plan <span className="font-normal text-gray-600">(required for normal and emergency)</span></label>
      <textarea id="ch-back" className={`${inputClass} min-h-24`} value={v.backoutPlan} maxLength={20000} onChange={(e) => set({ backoutPlan: e.target.value })} />
      <label htmlFor="ch-test" className="mt-3 block text-sm font-medium">Test plan (optional)</label>
      <textarea id="ch-test" className={`${inputClass} min-h-20`} value={v.testPlan} maxLength={20000} onChange={(e) => set({ testPlan: e.target.value })} />
      <div className="mt-3 flex flex-wrap gap-4">
        <div><label htmlFor="ch-start" className="block text-sm font-medium">Planned start (UTC)</label><input id="ch-start" type="datetime-local" className={sel} value={v.plannedStart} onChange={(e) => set({ plannedStart: e.target.value })} /></div>
        <div><label htmlFor="ch-end" className="block text-sm font-medium">Planned end (UTC)</label><input id="ch-end" type="datetime-local" className={sel} value={v.plannedEnd} onChange={(e) => set({ plannedEnd: e.target.value })} /></div>
      </div>
      <button type="submit" className={`${btnClass} mt-4`} disabled={busy || v.title.trim().length < 3 || !v.description.trim()}>{reference ? "Save draft" : "Create draft"}</button>
    </form>
  );
}
