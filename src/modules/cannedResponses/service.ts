import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import type { Actor } from "@/modules/identity/actor";
import { can } from "@/modules/identity/permissions";
import { adminWrite, assertAdmin, diff, type AdminDeps } from "@/modules/admin/shared";
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError, ValidationError } from "@/platform/errors";

// Canned responses (Release 2, 15.6): named reply texts. Agents insert one into the reply box and can edit it before sending; nothing is ever
// sent automatically and no placeholders are substituted ([OPEN]: company wording and any merge fields are for IT to decide).
// Managing them is an admin action (config.manage, [OPEN] could be opened to managers).

export const MAX_BODY = 5000;
const fields = {
  name: z.string().trim().min(1).max(100),
  body: z.string().trim().min(1).max(MAX_BODY),
  groupId: z.string().uuid().nullable().optional(),
};
export const CannedCreate = z.object(fields).strict();
export const CannedUpdate = z.object(fields).partial().extend({ active: z.boolean().optional() }).strict();

export interface CannedDTO { id: string; name: string; body: string; groupId: string | null; groupName: string | null; active: boolean }
type Db = Pick<PrismaClient, "cannedResponse">;
const select = { id: true, name: true, body: true, groupId: true, active: true, group: { select: { name: true } } } as const;
const toDto = (r: { id: string; name: string; body: string; groupId: string | null; active: boolean; group: { name: string } | null }): CannedDTO => ({ id: r.id, name: r.name, body: r.body, groupId: r.groupId, groupName: r.group?.name ?? null, active: r.active });

/** What an agent may insert: active responses for every group plus those for their own groups (managers and admins see all active ones). */
export async function listCannedForActor(db: Db, actor: Actor): Promise<CannedDTO[]> {
  if (!can(actor.role, "canned.use")) throw new ForbiddenError();
  const all = can(actor.role, "ticket.view.all");
  const rows = await db.cannedResponse.findMany({
    where: { active: true, ...(all ? {} : { OR: [{ groupId: null }, { groupId: { in: [...actor.groupIds] } }] }) },
    orderBy: { name: "asc" }, select,
  });
  return rows.map(toDto);
}

export async function listCannedAdmin(db: Db, actor: Actor): Promise<CannedDTO[]> {
  assertAdmin(actor);
  return (await db.cannedResponse.findMany({ orderBy: { name: "asc" }, select })).map(toDto);
}

async function checkRefs(tx: { assignmentGroup: PrismaClient["assignmentGroup"]; cannedResponse: PrismaClient["cannedResponse"] }, id: string | null, input: { name?: string; groupId?: string | null }) {
  if (input.groupId) {
    const g = await tx.assignmentGroup.findFirst({ where: { id: input.groupId, active: true }, select: { id: true } });
    if (!g) throw new UnprocessableError("GROUP_INVALID", "That group is not available.");
  }
  if (input.name !== undefined) {
    const clash = await tx.cannedResponse.findFirst({ where: { name: { equals: input.name, mode: "insensitive" }, ...(id ? { NOT: { id } } : {}) }, select: { id: true } });
    if (clash) throw new ConflictError("A canned response with that name already exists.");
  }
}

export async function createCanned(deps: AdminDeps, actor: Actor, input: z.infer<typeof CannedCreate>, requestId?: string) {
  assertAdmin(actor);
  return adminWrite(deps, actor, { action: "canned.create", entityType: "canned_response" }, async (tx) => {
    await checkRefs(tx, null, input);
    const r = await tx.cannedResponse.create({ data: { name: input.name, body: input.body, groupId: input.groupId ?? null } });
    return { result: { id: r.id }, entityId: r.id, changes: { name: r.name } };
  }, "A canned response with that name already exists.", requestId);
}

export async function updateCanned(deps: AdminDeps, actor: Actor, id: string, input: z.infer<typeof CannedUpdate>, requestId?: string) {
  assertAdmin(actor);
  if (Object.keys(input).length === 0) throw new ValidationError("Nothing to change.");
  return adminWrite(deps, actor, { action: "canned.update", entityType: "canned_response" }, async (tx) => {
    const before = await tx.cannedResponse.findUnique({ where: { id } });
    if (!before) throw new NotFoundError();
    await checkRefs(tx, id, input);
    const changes = diff(before as never, input as never);
    if (Object.keys(changes).length === 0) throw new ValidationError("Nothing to change.");
    // the audit trail records which fields changed, and for the body only that it changed (not the text)
    if (changes.body) changes.body = ["(changed)", "(changed)"];
    await tx.cannedResponse.update({ where: { id }, data: input });
    return { result: { id }, entityId: id, changes };
  }, "A canned response with that name already exists.", requestId);
}
