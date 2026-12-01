import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { CannedCreate, CannedUpdate, createCanned, listCannedAdmin, listCannedForActor, updateCanned } from "@/modules/cannedResponses/service";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
const deps = { db: prisma };
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });
const fail = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { status?: number; code?: string; message: string }; } throw new Error("expected a rejection"); };

describe("managing canned responses", () => {
  it("only admins create or change them, and each change is audited without copying the text", async () => {
    const admin = await W.actor("admin");
    for (const role of ["employee", "submitter", "agent", "manager"] as const) {
      const a = await W.actor(role);
      expect((await fail(createCanned(deps, a, { name: "x", body: "y" }))).status, role).toBe(403);
      expect((await fail(listCannedAdmin(prisma, a))).status, role).toBe(403);
    }
    const { id } = await createCanned(deps, admin, { name: "Password reset", body: "Please use the self-service portal." });
    await updateCanned(deps, admin, id, { body: "SECRET-WORDING v2" });
    const audit = await prisma.auditLog.findMany({ where: { entityType: "canned_response" }, orderBy: { id: "asc" } });
    expect(audit.map((a) => a.action)).toEqual(["canned.create", "canned.update"]);
    expect(JSON.stringify(audit[1].changes)).not.toContain("SECRET-WORDING");
    expect(JSON.stringify(audit[1].changes)).toContain("body");
  });

  it("names are unique ignoring case, bodies are limited, groups must be active, empty updates are refused", async () => {
    const admin = await W.actor("admin");
    const g = await W.group("Desk");
    const inactive = await prisma.assignmentGroup.create({ data: { name: "Old", active: false } });
    const { id } = await createCanned(deps, admin, { name: "Greeting", body: "Hello" });
    expect((await fail(createCanned(deps, admin, { name: "greeting", body: "x" }))).status).toBe(409);
    expect((await fail(createCanned(deps, admin, { name: "Other", body: "x", groupId: inactive.id }))).code).toBe("GROUP_INVALID");
    expect((await fail(updateCanned(deps, admin, id, {}))).status).toBe(400);
    expect((await fail(updateCanned(deps, admin, id, { body: "Hello" }))).status).toBe(400); // nothing changed
    expect((await fail(updateCanned(deps, admin, "00000000-0000-0000-0000-000000000000", { active: false }))).status).toBe(404);
    await updateCanned(deps, admin, id, { groupId: g.id });
    expect((await prisma.cannedResponse.findUniqueOrThrow({ where: { id } })).groupId).toBe(g.id);
    expect(CannedCreate.safeParse({ name: "a", body: "x".repeat(5001) }).success).toBe(false);
    expect(CannedCreate.safeParse({ name: "  ", body: "x" }).success).toBe(false);
    expect(CannedCreate.safeParse({ name: "a", body: "b", active: true }).success).toBe(false); // strict
    expect(CannedUpdate.safeParse({ id: "x" }).success).toBe(false);
  });
});

describe("what an agent can insert", () => {
  it("global responses plus those for their own groups, never inactive ones or other groups'; managers see all active", async () => {
    const admin = await W.actor("admin");
    const g1 = await W.group("Desk"), g2 = await W.group("Network");
    await createCanned(deps, admin, { name: "A global", body: "g" });
    await createCanned(deps, admin, { name: "B desk", body: "d", groupId: g1.id });
    await createCanned(deps, admin, { name: "C network", body: "n", groupId: g2.id });
    const off = await createCanned(deps, admin, { name: "D off", body: "o" });
    await updateCanned(deps, admin, off.id, { active: false });

    const agent = await W.actor("agent", [g1]);
    expect((await listCannedForActor(prisma, agent)).map((c) => c.name)).toEqual(["A global", "B desk"]);
    expect((await listCannedForActor(prisma, await W.actor("agent"))).map((c) => c.name)).toEqual(["A global"]);
    expect((await listCannedForActor(prisma, await W.actor("manager"))).map((c) => c.name)).toEqual(["A global", "B desk", "C network"]);
    for (const role of ["employee", "submitter"] as const) expect((await fail(listCannedForActor(prisma, await W.actor(role)))).status, role).toBe(403);
  });

  it("a group that has canned responses cannot be deleted out from under them", async () => {
    const admin = await W.actor("admin");
    const g = await W.group("Desk");
    await createCanned(deps, admin, { name: "Desk only", body: "d", groupId: g.id });
    await expect(prisma.assignmentGroup.delete({ where: { id: g.id } })).rejects.toThrow();
  });
});
