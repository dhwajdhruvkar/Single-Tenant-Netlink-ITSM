"use client";

import { useState } from "react";
import { btnClass, inputClass, useAdminApi } from "./useAdminApi";

export interface CategoryView { id: string; name: string; parentId: string | null; ticketTypes: string[]; defaultGroupId: string | null; sortOrder: number; active: boolean; requiresApproval?: boolean }

export function CategoriesAdmin({ categories, groups, approvalsEnabled = false }: { categories: CategoryView[]; groups: { id: string; name: string }[]; approvalsEnabled?: boolean }) {
  const { call, busy, error } = useAdminApi();
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState("");
  const [type, setType] = useState("");
  const [groupId, setGroupId] = useState("");
  const byId = new Map(categories.map((c) => [c.id, c]));
  const label = (c: CategoryView) => (c.parentId && byId.get(c.parentId) ? `${byId.get(c.parentId)!.name} › ${c.name}` : c.name);
  return (
    <div>
      <form className="mb-4 max-w-md rounded-md border border-line bg-surface p-3" aria-label="New category" onSubmit={async (e) => {
        e.preventDefault();
        const ok = await call("/api/admin/categories", "POST", { name, ...(parentId ? { parentId } : {}), ticketTypes: type ? [type] : [], ...(groupId ? { defaultGroupId: groupId } : {}) });
        if (ok) setName("");
      }}>
        <h2 className="section-title" style={{ margin: "0 0 8px" }}>New category</h2>
        {error ? <p role="alert" className="text-sm text-danger-fg">{error}</p> : null}
        <label htmlFor="c-name" className="field-label mt-3">Name</label>
        <input id="c-name" className={inputClass} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <label htmlFor="c-parent" className="field-label mt-3">Parent (optional)</label>
        <select id="c-parent" className={inputClass} value={parentId} onChange={(e) => setParentId(e.target.value)}><option value="">Top level</option>{categories.map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}</select>
        <label htmlFor="c-type" className="field-label mt-3">Applies to</label>
        <select id="c-type" className={inputClass} value={type} onChange={(e) => setType(e.target.value)}><option value="">Incidents and requests</option><option value="incident">Incidents only</option><option value="service_request">Service requests only</option></select>
        <label htmlFor="c-group" className="field-label mt-3">Default group (optional)</label>
        <select id="c-group" className={inputClass} value={groupId} onChange={(e) => setGroupId(e.target.value)}><option value="">Route to triage</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <button type="submit" className={`${btnClass} mt-3`} disabled={busy || !name.trim()}>Create category</button>
      </form>
      <table className="data-table">
        <caption className="sr-only">Categories</caption>
        <thead><tr><th scope="col">Category</th><th scope="col">Applies to</th><th scope="col">Default group</th><th scope="col">Active</th>{approvalsEnabled ? <th scope="col">Needs manager approval</th> : null}</tr></thead>
        <tbody>
          {categories.map((c) => (
            <tr key={c.id} className="border-b border-line">
              <td>{label(c)}</td>
              <td>{c.ticketTypes.length ? c.ticketTypes.join(", ").replace(/_/g, " ") : "all types"}</td>
              <td>{groups.find((g) => g.id === c.defaultGroupId)?.name ?? "triage"}</td>
              <td><label className="flex items-center gap-1"><input type="checkbox" checked={c.active} disabled={busy} onChange={(e) => call(`/api/admin/categories/${c.id}`, "PATCH", { active: e.target.checked })} /><span className="sr-only">{c.name} active</span></label></td>
              {approvalsEnabled ? <td><label className="flex items-center gap-1"><input type="checkbox" checked={Boolean(c.requiresApproval)} disabled={busy} onChange={(e) => call(`/api/admin/categories/${c.id}`, "PATCH", { requiresApproval: e.target.checked })} /><span className="sr-only">{c.name} needs approval</span></label></td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
