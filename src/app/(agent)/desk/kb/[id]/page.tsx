import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { can } from "@/modules/identity/permissions";
import { getForAuthors } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { NotFoundError } from "@/platform/errors";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";
import { ArticleEditor } from "@/ui/knowledge/ArticleEditor";

export const dynamic = "force-dynamic";

/** The status changes each role may make from each state (mirrors the service; the service re-checks). */
function movesFor(status: string, publisher: boolean): string[] {
  const m: Record<string, string[]> = { draft: ["in_review", ...(publisher ? ["published"] : [])], in_review: ["draft", ...(publisher ? ["published"] : [])], published: publisher ? ["archived"] : [], archived: publisher ? ["draft"] : [] };
  return m[status] ?? [];
}

export default async function EditArticle({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getPageActor();
  if (!actor) redirect(`/signin?callbackUrl=/desk/kb/${encodeURIComponent(id)}`);
  if (!can(actor.role, "kb.write")) return <Forbidden />;
  let a;
  try { a = await getForAuthors(prisma, actor, id); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  const publisher = can(actor.role, "kb.publish");
  const categories = await prisma.category.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const canEdit = publisher || a.status === "draft" || a.status === "in_review";
  return (
    <AppShell>
      <PageHeader title={a.title} description={`Status: ${a.status.replace("_", " ")} · version ${a.version} · by ${a.authorName}`} />
      <p className="mb-3 text-sm"><Link href="/desk/kb" className="font-medium text-link hover:underline">All articles</Link>{a.status === "published" ? <> · <Link href={`/kb/${a.slug}`} className="font-medium text-link hover:underline">View as readers see it</Link></> : null}</p>
      <ArticleEditor article={{ id: a.id, version: a.version, title: a.title, body: a.body, audience: a.audience, categoryId: a.categoryId, status: a.status }} categories={categories} moves={movesFor(a.status, publisher)} canEdit={canEdit} />
      <section className="mt-8 max-w-3xl" aria-label="Version history">
        <h2 className="section-title" style={{ margin: "0 0 8px" }}>Version history</h2>
        <ul className="mt-1 text-sm text-ink-2">{a.versions.map((v) => <li key={v.version}>Version {v.version}: {v.title} ({v.editedBy}, {v.createdAt.slice(0, 16).replace("T", " ")} UTC)</li>)}</ul>
      </section>
    </AppShell>
  );
}
