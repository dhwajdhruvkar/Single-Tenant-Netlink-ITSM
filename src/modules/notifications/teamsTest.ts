import { writeAudit } from "@/modules/audit/auditWriter";
import type { Actor } from "@/modules/identity/actor";
import { isGuid } from "@/modules/identity/claims";
import { assertAdmin } from "@/modules/admin/shared";
import { NotFoundError, UnprocessableError } from "@/platform/errors";
import type { PrismaClient } from "@prisma/client";
import type { TeamsDeps } from "./dispatcher";

/** Admin "send a test message" for one group's Teams channel. Says what is wrong in words IT can act on, without ever revealing the URL. */
export async function sendTeamsTest(deps: { db: PrismaClient; teams: TeamsDeps; appBaseUrl: string }, actor: Actor, groupId: string, requestId?: string): Promise<{ posted: true }> {
  assertAdmin(actor);
  if (!isGuid(groupId)) throw new NotFoundError();
  const g = await deps.db.assignmentGroup.findUnique({ where: { id: groupId }, select: { id: true, name: true, teamsWebhookUrlRef: true } });
  if (!g) throw new NotFoundError();
  if (!deps.teams.enabled()) throw new UnprocessableError("TEAMS_OFF", "Teams notifications are switched off (TEAMS_NOTIFICATIONS_ENABLED).");
  if (!g.teamsWebhookUrlRef) throw new UnprocessableError("TEAMS_NO_SETTING", "This group has no Teams webhook setting name yet.");
  const url = deps.teams.resolveWebhook(g.teamsWebhookUrlRef);
  if (!url) throw new UnprocessableError("TEAMS_SETTING_EMPTY", `The setting ${g.teamsWebhookUrlRef} is empty or not allowed on this server.`);
  try {
    await deps.teams.notifier().post(url, { title: `Test message for ${g.name}`, facts: [["Sent by", "Netlink ITSM administration"]], linkTitle: "Open the service desk", linkUrl: `${deps.appBaseUrl.replace(/\/+$/, "")}/desk` });
  } catch (e) {
    throw new UnprocessableError("TEAMS_POST_FAILED", `Teams did not accept the message: ${(e as Error).message}.`);
  }
  await writeAudit(deps.db, { action: "group.teams_test", actorType: "user", actorEmployeeId: actor.employeeId, entityType: "assignment_group", entityId: g.id, requestId, changes: null });
  return { posted: true };
}
