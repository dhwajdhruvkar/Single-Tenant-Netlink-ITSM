"use client";

import { useState } from "react";
import { btnClass, ghostClass, inputClass, useAdminApi } from "./useAdminApi";

export interface CannedView { id: string; name: string; body: string; groupId: string | null; groupName: string | null; active: boolean }

function EditRow({ c, groups }: { c: CannedView; groups: { id: string; name: string }[] }) {
  const { call, busy, error } = useAdminApi();
  const [name, setName] = useState(c.name);
  const [body, setBody] = useState(c.body);
  const [groupId, setGroupId] = useState(c.groupId ?? "");
  const dirty = name !== c.name || body !== c.body || groupId !== (c.groupId ?? "");
  return (
    <li className="rounded-md border border-gray-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium">{c.name}</span>
        <span className="text-xs text-gray-600">{c.groupName ?? "all groups"}{c.active ? "" : " · inactive"}</span>
        <label className="ml-auto flex items-center gap-1 text-sm"><input type="checkbox" checked={c.active} disabled={busy} onChange={(e) => call(`/api/admin/canned-responses/${c.id}`, "PATCH", { active: e.target.checked })} />Active<span className="sr-only"> {c.name}</span></label>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-sm text-blue-700">Edit</summary>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
        <label htmlFor={`n-${c.id}`} className="mt-2 block text-sm font-medium">Name</label>
        <input id={`n-${c.id}`} className={inputClass} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <label htmlFor={`b-${c.id}`} className="mt-2 block text-sm font-medium">Text</label>
        <textarea id={`b-${c.id}`} className={`${inputClass} min-h-24`} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
        <label htmlFor={`g-${c.id}`} className="mt-2 block text-sm font-medium">Available to</label>
        <select id={`g-${c.id}`} className={inputClass} value={groupId} onChange={(e) => setGroupId(e.target.value)}><option value="">All groups</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <button type="button" className={`${ghostClass} mt-2`} disabled={busy || !dirty || !name.trim() || !body.trim()} onClick={() => call(`/api/admin/canned-responses/${c.id}`, "PATCH", { ...(name !== c.name ? { name } : {}), ...(body !== c.body ? { body } : {}), ...(groupId !== (c.groupId ?? "") ? { groupId: groupId || null } : {}) })}>Save changes</button>
      </details>
    </li>
  );
}

export function CannedAdmin({ responses, groups }: { responses: CannedView[]; groups: { id: string; name: string }[] }) {
  const { call, busy, error } = useAdminApi();
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [groupId, setGroupId] = useState("");
  return (
    <div>
      <form className="mb-4 max-w-xl rounded-md border border-gray-200 bg-white p-3" aria-label="New canned response" onSubmit={async (e) => {
        e.preventDefault();
        if (await call("/api/admin/canned-responses", "POST", { name, body, ...(groupId ? { groupId } : {}) })) { setName(""); setBody(""); }
      }}>
        <h2 className="font-semibold">New canned response</h2>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
        <label htmlFor="cr-name" className="mt-2 block text-sm font-medium">Name</label>
        <input id="cr-name" className={inputClass} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <label htmlFor="cr-body" className="mt-2 block text-sm font-medium">Text</label>
        <textarea id="cr-body" className={`${inputClass} min-h-24`} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
        <label htmlFor="cr-group" className="mt-2 block text-sm font-medium">Available to</label>
        <select id="cr-group" className={inputClass} value={groupId} onChange={(e) => setGroupId(e.target.value)}><option value="">All groups</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <button type="submit" className={`${btnClass} mt-3`} disabled={busy || !name.trim() || !body.trim()}>Create canned response</button>
      </form>
      {responses.length === 0 ? <p className="text-sm text-gray-600">No canned responses yet.</p> : <ul className="space-y-2">{responses.map((c) => <EditRow key={c.id} c={c} groups={groups} />)}</ul>}
    </div>
  );
}
