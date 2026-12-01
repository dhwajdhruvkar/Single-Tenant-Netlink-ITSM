import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import * as intake from "@/modules/intake/service";
import * as changes from "@/modules/changes/service";
import * as approvals from "@/modules/approvals/service";
import * as knowledge from "@/modules/knowledge/service";
import * as canned from "@/modules/cannedResponses/service";
import * as admin from "@/modules/admin/categories";
import * as groups from "@/modules/admin/groups";
import * as sla from "@/modules/admin/sla";
import * as inbox from "@/modules/notifications/inbox";
import * as archive from "@/modules/tickets/archive";
import * as assign from "@/modules/tickets/assign";
import * as changeStatus from "@/modules/tickets/changeStatus";
import * as messages from "@/modules/tickets/messages";
import * as updateTicket from "@/modules/tickets/updateTicket";
import * as contracts from "@/modules/tickets/contracts";

// Every request-body schema must be strict: an unknown key (isAdmin, requesterEmployeeId, status, version...) is a 400, never silently dropped
// or, worse, passed to the database.
const modules = { intake, changes, approvals, knowledge, canned, admin, groups, sla, inbox, archive, contracts, assign, changeStatus, messages, updateTicket };

type Def = { type: string; in?: unknown; innerType?: unknown; options?: unknown[] };
/** The object schema(s) behind a value: a plain object, one wrapped in refine/pipe, or EVERY branch of a union (so a union cannot hide a non-strict option). */
function unwrap(s: unknown): z.ZodType[] {
  let cur = s as { _zod?: { def: Def } };
  for (let i = 0; i < 6 && cur?._zod; i++) {
    const def = cur._zod.def;
    if (def.type === "object") return [cur as unknown as z.ZodType];
    if (def.type === "union") return (def.options ?? []).flatMap(unwrap);
    cur = (def.in ?? def.innerType) as typeof cur;
  }
  return [];
}

const objects: [string, z.ZodType][] = [];
for (const [mod, exports] of Object.entries(modules))
  for (const [name, value] of Object.entries(exports)) {
    if (!value || typeof value !== "object" || !("_zod" in (value as object))) continue;
    unwrap(value).forEach((obj, i, all) => objects.push([`${mod}.${name}${all.length > 1 ? `[${i}]` : ""}`, obj]));
  }

describe("request schemas are strict", () => {
  // Every schema a route parses a body with (grep "readJson(req)" in src/app/api). A new one must be added here or the route test below fails.
  const BODY_SCHEMAS = ["ApprovalDecision", "ArchiveInput", "ResolveHeld", "CabUpdate", "ChangeCreate", "ChangeDecision", "ChangeTicketLinkInput", "ChangeTransition", "ChangeUpdate", "Assignment", "ArticleCreate", "ArticleStatus", "ArticleUpdate", "AssistedCreate", "CalendarCreate", "CannedCreate", "CannedUpdate", "CalendarUpdate", "CategoryCreate", "CategoryUpdate", "GroupCreate", "GroupUpdate", "HolidayAdd", "MarkRead", "MemberAdd", "MessageInput", "PolicyCreate", "PolicyUpdate", "SelfServiceCreate", "StatusChange", "TicketPatch"];
  it("covers every body schema the routes use", () => {
    const names = new Set(objects.map(([n]) => n.split(".")[1].replace(/\[\d+\]$/, "")));
    for (const n of BODY_SCHEMAS) expect(names.has(n), `${n} not found or not an object schema`).toBe(true);
  });
  it("every route body is parsed with one of those schemas", () => {
    const used = new Set<string>();
    const walk = (d: string) => readdirSync(d).forEach((n) => { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (n === "route.ts") for (const m of readFileSync(p, "utf8").matchAll(/(\w+)\.(?:parse|safeParse)\(await readJson\(req/g)) used.add(m[1]); });
    walk(join(process.cwd(), "src/app/api"));
    expect([...used].sort()).toEqual([...BODY_SCHEMAS].sort());
  });
  it.each(objects)("%s rejects unknown keys", (_name, schema) => {
    const def = (schema as unknown as { _zod: { def: { catchall?: { _zod: { def: { type: string } } } } } })._zod.def;
    expect(def.catchall?._zod.def.type, "add .strict()").toBe("never");
  });
});
