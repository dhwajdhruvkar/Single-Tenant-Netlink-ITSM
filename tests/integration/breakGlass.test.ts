import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { disconnect, resetDatabase, testPrisma } from "./setup";
import { DEFAULT_TEST_DATABASE_URL } from "./setup";
import { world } from "../support/world";

const prisma = testPrisma();
const W = world(prisma);
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await disconnect(); });

const URL_ = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
const hasPsql = spawnSync("psql", ["--version"]).status === 0;
// Without a local psql, use the one inside the compose Postgres container. Its name depends on the folder compose was started from, so look it up.
const container = hasPsql ? "" : (spawnSync("docker", ["ps", "-q", "--filter", "label=com.docker.compose.service=postgres", "--filter", `publish=${new URL(URL_).port || "5432"}`], { encoding: "utf8" }).stdout ?? "").trim().split(/\s+/)[0];
const viaDocker = container !== "" && spawnSync("docker", ["exec", container, "psql", "--version"]).status === 0;

/** Runs a script the way an operator would: psql with -v variables. */
function psql(file: string, vars: Record<string, string>) {
  const args = ["-v", "ON_ERROR_STOP=1", ...Object.entries(vars).flatMap(([k, v]) => ["-v", `${k}=${v}`])];
  if (hasPsql) return spawnSync("psql", [URL_, ...args, "-f", file], { encoding: "utf8" });
  const sql = readFileSync(file, "utf8");
  return spawnSync("docker", ["exec", "-i", container, "psql", "-U", "itsm", "-d", new URL(URL_).pathname.slice(1), ...args], { encoding: "utf8", input: sql });
}
const GRANT = "prisma/ops/break_glass_grant_admin.sql", REVOKE = "prisma/ops/break_glass_revoke_admin.sql";

describe.skipIf(!hasPsql && !viaDocker)("break-glass admin scripts", () => {
  it("grants a manual admin role by Entra object id, records it, and the role survives the next Entra sync", async () => {
    const a = await W.actor("agent", [], { displayName: "Ann Agent" });
    const oid = (await prisma.employee.findUniqueOrThrow({ where: { id: a.employeeId } })).entraObjectId;
    const r = psql(GRANT, { oid, reason: "Entra role assignment broken during incident INC-77", ticket: "INC-77" });
    expect(r.status, r.stderr).toBe(0);
    const acct = await prisma.userAccount.findUniqueOrThrow({ where: { id: a.userAccountId }, include: { roles: true } });
    expect(acct.role).toBe("admin");
    expect(acct.roles.filter((x) => x.role === "admin").map((x) => x.source)).toEqual(["manual"]);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "role.grant_break_glass" } });
    expect(audit).toMatchObject({ actorType: "system", entityType: "user_account", entityId: a.userAccountId });
    expect(audit.changes).toMatchObject({ role: ["agent", "admin"], reason: "Entra role assignment broken during incident INC-77", ticket: "INC-77", employeeId: a.employeeId });
    expect((audit.changes as { operator: string }).operator).toBeTruthy();
    // the application honours it on the very next request
    const { loadActor } = await import("@/modules/identity/loadActor");
    expect((await loadActor(prisma, { uaid: a.userAccountId, eid: a.employeeId, sv: acct.sessionVersion })).role).toBe("admin");
    // an Entra sync replaces only Entra-sourced roles; the manual grant stays
    await prisma.userAccountRole.deleteMany({ where: { userAccountId: a.userAccountId, source: "entra" } });
    expect((await prisma.userAccountRole.findMany({ where: { userAccountId: a.userAccountId } })).map((x) => `${x.role}/${x.source}`)).toContain("admin/manual");
  });

  it("is idempotent; refuses unknown, disabled or missing arguments without changing anything", async () => {
    const a = await W.actor("employee");
    const disabled = await W.actor("employee");
    await prisma.userAccount.update({ where: { id: disabled.userAccountId }, data: { status: "disabled" } });
    const oidOf = async (id: string) => (await prisma.employee.findUniqueOrThrow({ where: { id } })).entraObjectId;
    expect(psql(GRANT, { oid: await oidOf(a.employeeId), reason: "x", ticket: "T" }).status).toBe(0);
    expect(psql(GRANT, { oid: await oidOf(a.employeeId), reason: "x", ticket: "T" }).status).toBe(0);
    expect(await prisma.userAccountRole.count({ where: { userAccountId: a.userAccountId, role: "admin" } })).toBe(1);
    for (const vars of [{ oid: randomUUID(), reason: "x", ticket: "T" }, { oid: await oidOf(disabled.employeeId), reason: "x", ticket: "T" }]) {
      const r = psql(GRANT, vars);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/no active account/);
    }
    for (const [vars, msg] of [[{ reason: "x", ticket: "T" }, /pass -v oid/], [{ oid: await oidOf(a.employeeId), ticket: "T" }, /pass -v reason/], [{ oid: await oidOf(a.employeeId), reason: "x" }, /pass -v ticket/]] as const) {
      const r = psql(GRANT, vars as Record<string, string>);
      expect(r.status, "refusals must exit non-zero").not.toBe(0);
      expect(r.stderr).toMatch(msg);
    }
    expect(psql(REVOKE, { oid: randomUUID(), reason: "x", ticket: "T" }).status).not.toBe(0);
    expect((await prisma.userAccount.findUniqueOrThrow({ where: { id: disabled.userAccountId } })).role).toBe("employee");
    expect(await prisma.userAccountRole.count({ where: { userAccountId: disabled.userAccountId } })).toBe(0);
  });

  it("an e-mail address is never an accepted identity", async () => {
    const a = await W.actor("employee", [], { mail: "ann@example.test", userPrincipalName: "ann@example.test" });
    const r = psql(GRANT, { oid: "ann@example.test", reason: "x", ticket: "T" });
    expect(r.status).not.toBe(0);
    expect((await prisma.userAccount.findUniqueOrThrow({ where: { id: a.userAccountId } })).role).toBe("employee");
  });

  it("revoking removes only the manual admin role, falls back to the highest remaining role, signs the person out, and is audited", async () => {
    const a = await W.actor("manager");
    await prisma.userAccountRole.create({ data: { userAccountId: a.userAccountId, role: "manager", source: "entra" } });
    const oid = (await prisma.employee.findUniqueOrThrow({ where: { id: a.employeeId } })).entraObjectId;
    expect(psql(GRANT, { oid, reason: "incident", ticket: "INC-1" }).status).toBe(0);
    const before = (await prisma.userAccount.findUniqueOrThrow({ where: { id: a.userAccountId } })).sessionVersion;
    const r = psql(REVOKE, { oid, reason: "incident over", ticket: "INC-1" });
    expect(r.status, r.stderr).toBe(0);
    const acct = await prisma.userAccount.findUniqueOrThrow({ where: { id: a.userAccountId }, include: { roles: true } });
    expect(acct.role).toBe("manager");
    expect(acct.roles.map((x) => `${x.role}/${x.source}`)).toEqual(["manager/entra"]);
    expect(acct.sessionVersion).toBe(before + 1);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "role.revoke_break_glass" } });
    expect(audit.changes).toMatchObject({ role: ["admin", "manager"], ticket: "INC-1" });
    // with nothing left the effective role is employee
    const b = await W.actor("employee");
    const oidB = (await prisma.employee.findUniqueOrThrow({ where: { id: b.employeeId } })).entraObjectId;
    psql(GRANT, { oid: oidB, reason: "x", ticket: "T" });
    psql(REVOKE, { oid: oidB, reason: "x", ticket: "T" });
    expect((await prisma.userAccount.findUniqueOrThrow({ where: { id: b.userAccountId } })).role).toBe("employee");
  });
});
