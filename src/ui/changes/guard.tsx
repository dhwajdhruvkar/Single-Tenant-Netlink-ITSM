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
  draft: "bg-neutral-bg text-ink", submitted: "bg-warning-bg text-warning-fg", approved: "bg-success-bg text-success-fg", rejected: "bg-danger-bg text-danger-fg",
  scheduled: "bg-info-bg text-info-fg", implementing: "bg-info-bg text-info-fg", completed: "bg-success-bg text-success-fg", failed: "bg-danger-bg text-danger-fg", closed: "bg-surface-3 text-ink", cancelled: "bg-surface-3 text-ink-2",
};
