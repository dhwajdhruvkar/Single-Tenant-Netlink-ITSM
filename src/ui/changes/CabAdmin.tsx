"use client";

import { EmployeeSearch } from "@/ui/directory/EmployeeSearch";
import { useChangeApi } from "./changeApi";

export function CabAdmin({ members }: { members: { id: string; displayName: string; mail: string | null }[] }) {
  const { call, busy, error } = useChangeApi();
  const save = (ids: string[]) => call("/api/admin/change-settings", "PUT", { employeeIds: ids });
  return (
    <div className="max-w-xl">
      {error ? <p role="alert" className="mb-2 rounded border border-danger-border bg-danger-bg p-2 text-sm text-danger-fg">{error}</p> : null}
      <h2 className="section-title" style={{ margin: "0 0 8px" }}>Members ({members.length})</h2>
      <ul className="mt-1 space-y-1 text-sm">
        {members.map((m) => <li key={m.id} className="flex items-center gap-2"><span>{m.displayName}{m.mail ? ` (${m.mail})` : ""}</span><button type="button" className="text-xs font-medium text-link hover:underline" disabled={busy} aria-label={`Remove ${m.displayName}`} onClick={() => save(members.filter((x) => x.id !== m.id).map((x) => x.id))}>Remove</button></li>)}
        {members.length === 0 ? <li className="text-muted">No members yet: normal and emergency changes cannot be submitted.</li> : null}
      </ul>
      <h2 className="mt-4 text-sm font-semibold">Add a member</h2>
      <p className="text-xs text-muted">Members must be active agents, managers or admins who have signed in.</p>
      <div className="mt-1 max-w-sm"><EmployeeSearch onSelect={(e) => { if (!members.some((m) => m.id === e.id)) void save([...members.map((m) => m.id), e.id]); }} /></div>
    </div>
  );
}
