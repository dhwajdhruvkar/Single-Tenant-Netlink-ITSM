"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btnClass, ghostClass, inputClass } from "@/ui/admin/useAdminApi";

export interface EditorArticle { id: string; version: number; title: string; body: string; audience: string; categoryId: string | null; status: string }
const STATUS_LABEL: Record<string, string> = { draft: "Back to draft", in_review: "Submit for review", published: "Publish", archived: "Archive" };

/** Create or edit one article. `moves` are the status changes this person may make right now (computed on the server from their role). */
export function ArticleEditor({ article, categories, moves, canEdit }: { article?: EditorArticle; categories: { id: string; name: string }[]; moves: string[]; canEdit: boolean }) {
  const router = useRouter();
  const [title, setTitle] = useState(article?.title ?? "");
  const [body, setBody] = useState(article?.body ?? "");
  const [audience, setAudience] = useState(article?.audience ?? "employees");
  const [categoryId, setCategoryId] = useState(article?.categoryId ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function send(url: string, method: "POST" | "PATCH", payload: Record<string, unknown>): Promise<{ ok: boolean; data?: Record<string, unknown> }> {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown>; error?: { code?: string; message?: string; details?: { issues?: { path: string; message: string }[] } } } | null;
      if (res.ok) return { ok: true, data: json?.data };
      const issue = json?.error?.details?.issues?.[0];
      setMessage({ kind: "error", text: json?.error?.code === "STALE_VERSION" ? "Someone else changed this article. Reload the page to see their version; your text is still in the box." : issue ? `${issue.path || "request"}: ${issue.message}` : (json?.error?.message ?? "That did not work.") });
      return { ok: false };
    } catch {
      setMessage({ kind: "error", text: "Network error. Nothing was saved." });
      return { ok: false };
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!article) {
      const r = await send("/api/kb/manage", "POST", { title, body, audience, ...(categoryId ? { categoryId } : {}) });
      if (r.ok && r.data) router.push(`/desk/kb/${String(r.data.id)}`);
      return;
    }
    const r = await send(`/api/kb/manage/${article.id}`, "PATCH", { version: article.version, title, body, audience, categoryId: categoryId || null });
    if (r.ok) { setMessage({ kind: "ok", text: "Saved." }); router.refresh(); }
  }

  async function move(to: string) {
    if (!article) return;
    const r = await send(`/api/kb/manage/${article.id}/status`, "POST", { version: article.version, to });
    if (r.ok) router.refresh();
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label={article ? "Edit article" : "New article"} className="max-w-3xl">
      {message ? <p role={message.kind === "error" ? "alert" : "status"} className={`mb-3 rounded border p-2 text-sm ${message.kind === "error" ? "border-red-300 bg-red-50 text-red-800" : "border-green-300 bg-green-50 text-green-800"}`}>{message.text}</p> : null}
      <label htmlFor="kb-title" className="block text-sm font-medium">Title</label>
      <input id="kb-title" className={inputClass} value={title} maxLength={200} disabled={!canEdit} onChange={(e) => setTitle(e.target.value)} />
      <label htmlFor="kb-body" className="mt-3 block text-sm font-medium">Text <span className="font-normal text-gray-600">(plain text; blank lines make paragraphs)</span></label>
      <textarea id="kb-body" className={`${inputClass} min-h-72 font-mono`} value={body} maxLength={50000} disabled={!canEdit} onChange={(e) => setBody(e.target.value)} />
      <div className="mt-3 flex flex-wrap gap-4">
        <div>
          <label htmlFor="kb-audience" className="block text-sm font-medium">Who can read it</label>
          <select id="kb-audience" className={inputClass} value={audience} disabled={!canEdit} onChange={(e) => setAudience(e.target.value)}><option value="employees">Everyone</option><option value="agents">Agents only</option></select>
        </div>
        <div>
          <label htmlFor="kb-category" className="block text-sm font-medium">Category (optional)</label>
          <select id="kb-category" className={inputClass} value={categoryId} disabled={!canEdit} onChange={(e) => setCategoryId(e.target.value)}><option value="">None</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {canEdit ? <button type="submit" className={btnClass} disabled={busy || title.trim().length < 3 || !body.trim()}>{article ? "Save changes" : "Create draft"}</button> : <span className="text-sm text-gray-600">Only a manager can edit a published or archived article.</span>}
        {article ? moves.map((m) => <button key={m} type="button" className={ghostClass} disabled={busy} onClick={() => move(m)}>{STATUS_LABEL[m]}</button>) : null}
      </div>
    </form>
  );
}
