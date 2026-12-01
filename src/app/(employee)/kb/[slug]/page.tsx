import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getPublishedBySlug } from "@/modules/knowledge/service";
import { prisma } from "@/platform/db/prisma";
import { NotFoundError } from "@/platform/errors";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";

export const dynamic = "force-dynamic";

export default async function ArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await getPageActor();
  if (!actor) redirect(`/signin?callbackUrl=/kb/${encodeURIComponent(slug)}`);
  let a;
  try { a = await getPublishedBySlug(prisma, actor, slug); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  return (
    <AppShell>
      <p className="mb-2 text-sm"><Link href="/kb" className="text-blue-700 underline">Knowledge base</Link></p>
      <article className="max-w-3xl">
        <h1 className="text-2xl font-semibold text-gray-900">{a.title}</h1>
        <p className="mt-1 text-xs text-gray-600">{a.categoryName ? `${a.categoryName} · ` : ""}Updated {a.updatedAt.slice(0, 10)}</p>
        {/* Plain text on purpose: React escapes it, whitespace is kept, nothing is interpreted as markup. */}
        <div className="mt-4 whitespace-pre-wrap break-words text-sm leading-6 text-gray-900">{a.body}</div>
        <p className="mt-8 text-sm text-gray-700">Did this not solve it? <Link href="/my/tickets/new" className="text-blue-700 underline">Create a ticket</Link>.</p>
      </article>
    </AppShell>
  );
}
