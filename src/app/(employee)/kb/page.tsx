import Link from "next/link";
import { redirect } from "next/navigation";
import { listPublished, searchPublished } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { Card, PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";

export default async function KnowledgeBase({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/kb");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 100);
  const page = Math.max(1, Number(sp.page) || 1);
  const result = q ? { data: await searchPublished(prisma, actor, q), total: null as number | null } : await listPublished(prisma, actor, page);
  const pages = result.total === null ? 1 : Math.max(1, Math.ceil(result.total / 25));
  return (
    <AppShell>
      <PageHeader title="Knowledge base" description="Answers to common questions." />
      <form method="get" role="search" className="mb-4 flex gap-2">
        <label htmlFor="kb-q" className="sr-only">Search articles</label>
        <input id="kb-q" name="q" defaultValue={q} maxLength={100} placeholder="Search articles" className="input max-w-md" />
        <button type="submit" className="btn btn-ghost">Search</button>
      </form>
      {result.data.length === 0 ? <p className="text-sm text-muted">{q ? "No articles match your search." : "There are no articles yet."}</p> : (
        <ul className="space-y-3">
          {result.data.map((a) => (
            <li key={a.id}><Card><Link href={`/kb/${a.slug}`} className="font-medium font-medium text-link hover:underline">{a.title}</Link>{a.audience === "agents" ? <span className="ml-2 rounded bg-warning-bg px-1.5 py-0.5 text-xs text-warning-fg">Agents only</span> : null}<p className="mt-1 text-sm text-ink-2">{a.excerpt}</p></Card></li>
          ))}
        </ul>
      )}
      {pages > 1 ? <nav aria-label="Pages" className="mt-4 flex gap-3 text-sm">{page > 1 ? <Link href={`/kb?page=${page - 1}`} className="font-medium text-link hover:underline">Previous</Link> : null}<span>Page {page} of {pages}</span>{page < pages ? <Link href={`/kb?page=${page + 1}`} className="font-medium text-link hover:underline">Next</Link> : null}</nav> : null}
    </AppShell>
  );
}
