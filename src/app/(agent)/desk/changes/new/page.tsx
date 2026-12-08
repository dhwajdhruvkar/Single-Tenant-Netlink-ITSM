import Link from "next/link";
import { AppShell } from "@/ui/AppShell";
import { ChangeForm } from "@/ui/changes/ChangeForm";
import { changesActor } from "@/ui/changes/guard";
import { Forbidden } from "@/ui/Forbidden";
import { PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";

export default async function NewChange() {
  const actor = await changesActor("/desk/changes/new", "change.create");
  if (!actor) return <Forbidden />;
  return <AppShell><PageHeader title="Raise a change" description="Save a draft first; you submit it for approval from the next page." /><p className="mb-3 text-sm"><Link href="/desk/changes" className="font-medium text-link hover:underline">All changes</Link></p><ChangeForm /></AppShell>;
}
