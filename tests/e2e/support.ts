import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import type { Browser, BrowserContext } from "@playwright/test";
import { encode } from "next-auth/jwt";

export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3210";
export const prisma = new PrismaClient({ datasourceUrl: process.env.E2E_DATABASE_URL });
export type Role = "employee" | "submitter" | "agent" | "manager" | "admin";
export interface TestUser { employeeId: string; accountId: string; sessionVersion: number; role: Role; name: string }

let n = 0;
export async function makeUser(role: Role, opts: { name?: string; groups?: string[] } = {}): Promise<TestUser> {
  const name = opts.name ?? `${role} ${++n} ${randomUUID().slice(0, 4)}`;
  const e = await prisma.employee.create({ data: { entraObjectId: randomUUID(), userPrincipalName: `u${randomUUID().slice(0, 8)}@example.test`, mail: `m${randomUUID().slice(0, 8)}@example.test`, displayName: name } });
  const a = await prisma.userAccount.create({ data: { employeeId: e.id, role } });
  for (const groupId of opts.groups ?? []) await prisma.assignmentGroupMember.create({ data: { groupId, employeeId: e.id } });
  return { employeeId: e.id, accountId: a.id, sessionVersion: a.sessionVersion, role, name };
}

/** The cookie Auth.js sets after a successful Entra sign-in (JWT session with just the three claims the app keeps). */
export async function cookieValue(u: TestUser, over: { secret?: string; maxAge?: number; sv?: number } = {}): Promise<string> {
  return encode({ token: { uaid: u.accountId, eid: u.employeeId, sv: over.sv ?? u.sessionVersion }, secret: over.secret ?? process.env.E2E_AUTH_SECRET!, salt: "authjs.session-token", maxAge: over.maxAge ?? 3600 });
}

export async function contextFor(browser: Browser, u: TestUser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ baseURL: BASE });
  await ctx.addCookies([{ name: "authjs.session-token", value: await cookieValue(u), url: BASE }]);
  return ctx;
}

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
