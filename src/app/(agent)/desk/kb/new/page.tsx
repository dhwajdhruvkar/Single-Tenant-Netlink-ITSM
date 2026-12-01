import { redirect } from "next/navigation";
import { can } from "@/modules/identity/permissions";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { AppShell } from "@/ui/AppShell";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";
import { ArticleEditor } from "@/ui/knowledge/ArticleEditor";

export const dynamic = "force-dynamic";

export default async function NewArticle() {
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/desk/kb/new");
  if (!can(actor.role, "kb.write")) return <Forbidden />;
  const categories = await prisma.category.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  return <AppShell><PageHeader title="New article" /><ArticleEditor categories={categories} moves={[]} canEdit /></AppShell>;
}
