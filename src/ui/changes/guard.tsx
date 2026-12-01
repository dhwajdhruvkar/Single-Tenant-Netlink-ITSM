import { notFound, redirect } from "next/navigation";
import type { Actor } from "@/modules/identity/actor";
import { can } from "@/modules/identity/permissions";
import { loadConfig } from "@/platform/config/env";
import { getPageActor } from "@/platform/http/pageActor";

/** Shared by the change pages: switched off = no such page; signed out = sign in; employees = nothing to see. Returns the actor or null (render Forbidden). */
export async function changesActor(path: string, permission: "change.view" | "change.create" | "config.manage" = "change.view"): Promise<Actor | null> {
  if (!loadConfig().CHANGES_ENABLED) notFound();
  const actor = await getPageActor();
  if (!actor) redirect(`/signin?callbackUrl=${encodeURIComponent(path)}`);
  return can(actor.role, permission) ? actor : null;
}

export const STATUS_STYLE: Record<string, string> = {
  draft: "bg-gray-100 text-gray-800", submitted: "bg-amber-100 text-amber-900", approved: "bg-green-100 text-green-900", rejected: "bg-red-100 text-red-900",
  scheduled: "bg-blue-100 text-blue-900", implementing: "bg-blue-200 text-blue-950", completed: "bg-green-100 text-green-900", failed: "bg-red-100 text-red-900", closed: "bg-gray-200 text-gray-800", cancelled: "bg-gray-200 text-gray-700",
};
