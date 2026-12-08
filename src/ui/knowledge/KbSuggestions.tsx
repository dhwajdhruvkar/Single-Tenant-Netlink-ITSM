"use client";

import { useEffect, useState } from "react";

interface Hit { slug: string; title: string; excerpt: string }

/** "These articles might help" under the subject of a new ticket. Quiet by design: no error messages, never blocks submitting, opens articles in a new tab. */
export function KbSuggestions({ subject }: { subject: string }) {
  const [hits, setHits] = useState<{ for: string; items: Hit[] } | null>(null);
  useEffect(() => {
    const q = subject.trim();
    if (q.length < 4) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/kb/suggest?q=${encodeURIComponent(q)}`, { signal: ctl.signal });
        if (!res.ok) return;
        const json = (await res.json()) as { data: Hit[] };
        setHits({ for: q, items: json.data });
      } catch { /* suggestions are optional */ }
    }, 600);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [subject]);

  const shown = hits && hits.for === subject.trim() && subject.trim().length >= 4 ? hits.items : [];
  if (shown.length === 0) return null;
  return (
    <aside aria-label="Suggested articles" className="mb-4 rounded-md border border-info-border bg-brand-tint p-3 text-sm">
      <h2 className="font-medium text-ink">These articles might help</h2>
      <ul className="mt-1 space-y-1">
        {shown.map((h) => (
          <li key={h.slug}>
            <a href={`/kb/${encodeURIComponent(h.slug)}`} target="_blank" rel="noopener noreferrer" className="font-medium text-link hover:underline">{h.title}</a>
            <span className="block text-xs text-muted">{h.excerpt}</span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
