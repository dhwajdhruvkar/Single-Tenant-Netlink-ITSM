import Link from "next/link";
import { redirect } from "next/navigation";
import { can } from "@/modules/identity/permissions";
import { listForAuthors, type Status } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { Forbidden } from "@/ui/Forbidden";
import { Card, PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";
const STATUSES: Status[] = ["draft", "in_review", "published", "archived"];

export default async function ManageArticles({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/desk/kb");
  if (!can(actor.role, "kb.write")) return <Forbidden />;
  const sp = await searchParams;
  const status = STATUSES.find((s) => s === sp.status);
  const articles = await listForAuthors(prisma, actor, { status, q: sp.q?.slice(0, 100) });
  return (
    <AppShell>
      <PageHeader title="Knowledge base articles" description="Write drafts and submit them for review. A manager publishes." />
      <p className="mb-3"><Link href="/desk/kb/new" className="text-sm text-blue-700 underline">Write a new article</Link></p>
      <form method="get" role="search" className="mb-3 flex flex-wrap items-end gap-2">
        <div><label htmlFor="kb-s" className="block text-xs text-gray-600">Search</label><input id="kb-s" name="q" defaultValue={sp.q ?? ""} maxLength={100} className="rounded-md border border-gray-300 px-2 py-1 text-sm" /></div>
        <div><label htmlFor="kb-st" className="block text-xs text-gray-600">Status</label><select id="kb-st" name="status" defaultValue={status ?? ""} className="rounded-md border border-gray-300 px-2 py-1 text-sm"><option value="">Any</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select></div>
        <button type="submit" className="rounded-md border border-gray-300 px-3 py-1 text-sm hover:bg-gray-50">Apply</button>
      </form>
      <Card>
        {articles.length === 0 ? <p className="text-sm text-gray-600">No articles.</p> : (
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Articles</caption>
            <thead className="border-b text-xs uppercase text-gray-500"><tr><th scope="col" className="px-2 py-1">Title</th><th scope="col" className="px-2 py-1">Status</th><th scope="col" className="px-2 py-1">Readers</th><th scope="col" className="px-2 py-1">Updated</th></tr></thead>
            <tbody>{articles.map((a) => <tr key={a.id} className="border-b border-gray-100"><th scope="row" className="px-2 py-1 font-normal"><Link href={`/desk/kb/${a.id}`} className="text-blue-700 underline">{a.title}</Link></th><td className="px-2 py-1">{a.status.replace("_", " ")}</td><td className="px-2 py-1">{a.audience === "agents" ? "agents" : "everyone"}</td><td className="px-2 py-1">{a.updatedAt.slice(0, 10)}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </AppShell>
  );
}
