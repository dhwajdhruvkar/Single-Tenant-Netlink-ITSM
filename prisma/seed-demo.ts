// Local demonstration data: `npm run db:seed:demo` (scripts/dev.mjs runs it for you).
//
// SYNTHETIC DATA ONLY, and only into the local itsm_dev database: it refuses to run unless every check in src/platform/localOnly.ts passes
// (APP_ENV=local, not production, loopback database named itsm_dev, no hosting platform detected). Everything is created through the same
// service functions the application uses (tickets, assignment, status changes, messages, approvals, changes, knowledge, SLA), so the data
// obeys the real business rules and leaves a real audit trail.
//
// Idempotent: a CompanySetting marker (demo.seed) records that the demo set was loaded; a second run only tops up reference rows and exits.
import { PrismaClient } from "@prisma/client";
import { addHoliday, createCalendar, createPolicy } from "../src/modules/admin/sla";
import { addMember, createGroup } from "../src/modules/admin/groups";
import { createCategory } from "../src/modules/admin/categories";
import { decideApproval } from "../src/modules/approvals/service";
import { createChange, decideChange, setCab, transitionChange } from "../src/modules/changes/service";
import { runFullSync } from "../src/modules/directory/syncService";
import type { Actor } from "../src/modules/identity/actor";
import { DEMO_PERSONAS } from "../src/modules/identity/demoPersonas";
import { loadActor } from "../src/modules/identity/loadActor";
import type { AppRole } from "../src/modules/identity/roleMapping";
import { changeArticleStatus, createArticle } from "../src/modules/knowledge/service";
import { DEMO_OIDS, LocalDirectoryProvider } from "../src/modules/local/demoDirectory";
import { evaluateSla } from "../src/modules/sla/evaluate";
import { assignTicket } from "../src/modules/tickets/assign";
import { changeStatus } from "../src/modules/tickets/changeStatus";
import { createTicket, type CreateTicketCommand } from "../src/modules/tickets/createTicket";
import { addMessage } from "../src/modules/tickets/messages";
import { fixedClock, type Clock } from "../src/platform/clock";
import { checkLocalEnvironment, DEMO_SEED_MARKER } from "../src/platform/localOnly";
import { seedReference, SERVICE_DESK_GROUP } from "./seed-reference";

const persona = (key: string) => DEMO_PERSONAS.find((p) => p.key === key)!;
const HOUR = 3600_000;

export async function seedDemo(db: PrismaClient, log: (m: string) => void = console.log): Promise<{ created: boolean }> {
  await seedReference(db);
  if (await db.companySetting.findUnique({ where: { key: DEMO_SEED_MARKER } })) {
    log("demo data already loaded (marker demo.seed present): nothing to do");
    return { created: false };
  }

  // ---------- people: the synthetic directory, loaded through the normal sync ----------
  const stats = await runFullSync(db, new LocalDirectoryProvider(), { companyName: undefined, excludeUpnPrefixes: ["svc-"] });
  log(`directory: ${JSON.stringify(stats)}`);
  const emp = async (oid: string) => (await db.employee.findUniqueOrThrow({ where: { entraObjectId: oid } })).id;

  // accounts and manual role grants (the demo stands in for the Entra app roles a real tenant would send)
  const roleOf = new Map<string, AppRole>([
    ...DEMO_PERSONAS.map((p) => [p.oid, p.role] as [string, AppRole]),
    [DEMO_OIDS.infraAgent, "agent"], [DEMO_OIDS.networkAgent, "agent"], [DEMO_OIDS.appsAgent, "agent"], [DEMO_OIDS.deskAgent2, "agent"],
    [DEMO_OIDS.financeLead, "employee"], [DEMO_OIDS.opsLead, "employee"], [DEMO_OIDS.ceo, "employee"],
  ]);
  for (const [oid, role] of roleOf) {
    const employeeId = await emp(oid);
    const account = await db.userAccount.upsert({ where: { employeeId }, create: { employeeId, role }, update: { role } });
    if (role !== "employee") await db.userAccountRole.upsert({ where: { userAccountId_role_source: { userAccountId: account.id, role, source: "manual" } }, create: { userAccountId: account.id, role, source: "manual" }, update: {} });
  }
  const actorFor = async (oid: string): Promise<Actor> => {
    const account = await db.userAccount.findUniqueOrThrow({ where: { employeeId: await emp(oid) } });
    return loadActor(db, { uaid: account.id, eid: account.employeeId, sv: account.sessionVersion });
  };
  const admin = await actorFor(persona("admin").oid);
  const ids = {
    employee: await emp(persona("employee").oid), submitter: await emp(persona("submitter").oid), agent: await emp(persona("agent").oid),
    manager: await emp(persona("manager").oid), admin: await emp(persona("admin").oid), infra: await emp(DEMO_OIDS.infraAgent),
    network: await emp(DEMO_OIDS.networkAgent), apps: await emp(DEMO_OIDS.appsAgent), desk2: await emp(DEMO_OIDS.deskAgent2), payroll: await emp("0de30000-0000-4000-8000-000000000122"),
  };

  // ---------- assignment groups ----------
  const serviceDesk = await db.assignmentGroup.findUniqueOrThrow({ where: { name: SERVICE_DESK_GROUP } });
  await db.assignmentGroup.update({ where: { id: serviceDesk.id }, data: { teamsWebhookUrlRef: "TEAMS_WEBHOOK_SERVICE_DESK" } });
  const group = async (name: string, description: string, ref: string) =>
    (await db.assignmentGroup.findUnique({ where: { name } }))?.id ?? (await createGroup({ db }, admin, { name, description, isTriage: false, strategy: "manual", teamsWebhookUrlRef: ref })).id;
  const infra = await group("Infrastructure", "Servers, storage, backups and end-user hardware.", "TEAMS_WEBHOOK_INFRASTRUCTURE");
  const network = await group("Network Support", "LAN, Wi-Fi, VPN and internet connectivity.", "TEAMS_WEBHOOK_NETWORK");
  const apps = await group("Application Support", "Business applications, e-mail and accounts.", "TEAMS_WEBHOOK_APPLICATIONS");
  const member = async (groupId: string, employeeId: string, role: "member" | "lead" = "member") => {
    if (!(await db.assignmentGroupMember.findFirst({ where: { groupId, employeeId } }))) await addMember({ db }, admin, groupId, { employeeId, role });
  };
  await member(serviceDesk.id, ids.agent, "lead"); await member(serviceDesk.id, ids.desk2); await member(serviceDesk.id, ids.manager);
  await member(infra, ids.infra, "lead"); await member(infra, ids.agent);
  await member(network, ids.network, "lead"); await member(network, ids.agent);
  await member(apps, ids.apps, "lead"); await member(apps, ids.agent);

  // ---------- categories ----------
  const category = async (name: string, defaultGroupId: string, extra: { requiresApproval?: boolean; ticketTypes?: ("incident" | "service_request")[] } = {}) =>
    (await db.category.findFirst({ where: { name, parentId: null } }))?.id ??
    (await createCategory({ db }, admin, { name, defaultGroupId, ticketTypes: extra.ticketTypes ?? [], sortOrder: 10, requiresApproval: extra.requiresApproval ?? false })).id;
  const cat = {
    hardware: await category("Hardware", infra),
    software: await category("Software", apps),
    network: await category("Network", network),
    access: await category("Access", serviceDesk.id, { requiresApproval: true, ticketTypes: ["service_request"] }),
    email: await category("Email", apps),
  };

  // ---------- SLA: office-hours calendar, holidays, service-request targets ----------
  const officeHours = (await db.businessCalendar.findUnique({ where: { name: "Office hours (demo)" } }))?.id ??
    (await createCalendar({ db }, admin, { name: "Office hours (demo)", timezone: "Asia/Kolkata", workDays: [1, 2, 3, 4, 5], startMinute: 9 * 60, endMinute: 18 * 60 })).id;
  const year = new Date().getUTCFullYear() + 1;
  for (const [date, name] of [[`${year}-01-26`, "Republic Day (demo)"], [`${year}-08-15`, "Independence Day (demo)"], [`${year}-10-02`, "Gandhi Jayanti (demo)"]] as const) {
    if (!(await db.businessHoliday.findFirst({ where: { calendarId: officeHours, date: new Date(`${date}T00:00:00Z`) } }))) await addHoliday({ db }, admin, officeHours, { date, name });
  }
  for (const [priority, responseMinutes, resolveMinutes] of [["p3", 480, 2880], ["p4", 960, 7200]] as const) {
    const name = `${priority.toUpperCase()} service request, office hours (demo)`;
    if (!(await db.slaPolicy.findUnique({ where: { name } }))) await createPolicy({ db }, admin, { name, priority, ticketType: "service_request", responseMinutes, resolveMinutes, calendarId: officeHours });
  }

  // ---------- tickets in every state ----------
  const employee = await actorFor(persona("employee").oid);
  const submitter = await actorFor(persona("submitter").oid);
  const manager = await actorFor(persona("manager").oid);
  const agent = await actorFor(persona("agent").oid); // loaded after the group memberships above, so it sees those queues
  const networkAgent = await actorFor(DEMO_OIDS.networkAgent);
  const infraAgent = await actorFor(DEMO_OIDS.infraAgent);

  const version = async (reference: string) => (await db.ticket.findUniqueOrThrow({ where: { reference } })).version;
  const open = async (actor: Actor, key: string, cmd: Omit<CreateTicketCommand, "attachmentIds" | "channel" | "requester"> & Partial<Pick<CreateTicketCommand, "requester" | "channel">>, clock?: Clock) =>
    (await createTicket({ db, clock, approvals: { enabled: true } }, actor, { attachmentIds: [], channel: "portal", requester: { kind: "self" }, idempotencyKey: `demo-seed:${key}`, ...cmd })).ticket.reference;
  const assign = async (actor: Actor, reference: string, groupId: string, assigneeEmployeeId: string | "me" | null, clock?: Clock) =>
    assignTicket({ db, clock }, actor, reference, { version: await version(reference), groupId, assigneeEmployeeId });
  const move = async (actor: Actor, reference: string, input: Record<string, unknown>, clock?: Clock) =>
    changeStatus({ db, clock }, actor, reference, { version: await version(reference), ...(input as { to: "in_progress" }) });
  const say = (actor: Actor, reference: string, body: string, visibility: "public" | "internal" = "public", clock?: Clock) => addMessage({ db, clock }, actor, reference, { body, visibility, attachmentIds: [] });

  // 1. new: waiting in the Infrastructure queue
  await open(employee, "new", { type: "incident", categoryId: cat.hardware, subject: "Laptop battery drains within an hour", description: "Since last week my laptop battery goes from full to empty in about an hour, even with only e-mail open.", impact: "low", urgency: "medium" });

  // 2. assigned: Network Support, to the network engineer
  const assigned = await open(employee, "assigned", { type: "incident", categoryId: cat.network, subject: "Cannot reach the finance shared drive", description: "The S: drive shows 'network path not found' from my desk. Colleagues next to me can open it.", impact: "medium", urgency: "medium" });
  await assign(manager, assigned, network, ids.network);

  // 3. in progress: the demo agent took it, replied, and left an internal note
  const inProgress = await open(employee, "in-progress", { type: "incident", categoryId: cat.email, subject: "Outlook keeps asking for my password", description: "Outlook prompts for my password every few minutes since this morning.", impact: "low", urgency: "high" });
  await assign(agent, inProgress, apps, "me");
  await move(agent, inProgress, { to: "in_progress" });
  await say(agent, inProgress, "Thanks for reporting this. I'm looking at your account's sign-in logs now and will update you within the hour.");
  await say(agent, inProgress, "Internal: credential prompt loop matches the known issue after the mail profile update. Try a profile reset first.", "internal");
  await say(employee, inProgress, "Thank you, it happened again just now.");

  // 4. awaiting requester (on hold)
  const awaiting = await open(employee, "awaiting", { type: "incident", categoryId: cat.software, subject: "Spreadsheet add-in missing after update", description: "The reporting add-in disappeared from the ribbon after yesterday's update.", impact: "low", urgency: "low" });
  await assign(agent, awaiting, apps, "me");
  await say(agent, awaiting, "Could you tell me which version of the add-in you had installed, and send a screenshot of the ribbon?");
  await move(agent, awaiting, { to: "on_hold", holdReason: "awaiting_requester" });

  // 5. resolved: waiting for the requester to confirm
  const resolved = await open(employee, "resolved", { type: "incident", categoryId: cat.hardware, subject: "Second monitor not detected", description: "My second monitor stays black after I docked the laptop.", impact: "low", urgency: "medium" });
  await assign(infraAgent, resolved, infra, "me");
  await say(infraAgent, resolved, "Replaced the faulty display cable at your desk. Please confirm the monitor works now.");
  await move(infraAgent, resolved, { to: "resolved", resolutionCode: "hardware_replaced", resolutionNotes: "Display cable replaced." });

  // 6. closed: resolved and confirmed by the requester
  const closed = await open(employee, "closed", { type: "service_request", categoryId: cat.software, subject: "Install PDF editor", description: "I need a PDF editor to fill in supplier forms.", impact: "low", urgency: "low" });
  await assign(agent, closed, apps, "me");
  await move(agent, closed, { to: "resolved", resolutionCode: "fulfilled", resolutionNotes: "Installed the approved PDF editor from the software catalogue." });
  await move(employee, closed, { to: "closed" });

  // 7. overdue / SLA breached: raised two days ago and still open
  const past = fixedClock(new Date(Date.now() - 50 * HOUR));
  const breached = await open(employee, "breached", { type: "incident", categoryId: cat.network, subject: "Wi-Fi drops every few minutes in meeting room 2", description: "Video calls in meeting room 2 disconnect several times an hour.", impact: "medium", urgency: "high" }, past);
  await assign(manager, breached, network, ids.network, past);

  // 8. P1: major incident raised by the agent for the whole office
  const p1 = await open(agent, "p1", { type: "incident", categoryId: cat.network, subject: "Branch office has no internet access", description: "All users at the branch office lost internet access at 09:10. Phones are also affected.", impact: "high", urgency: "high", channel: "phone", assignmentGroupId: network, assigneeEmployeeId: ids.network });
  await say(networkAgent, p1, "ISP has confirmed a fibre cut near the branch. Failover to the 4G backup link is being arranged.");

  // 9. service request raised by the submitter on behalf of a colleague
  await open(submitter, "on-behalf", { type: "service_request", categoryId: cat.hardware, subject: "Laptop for new starter in Payroll", description: "New starter joins Payroll next Monday and needs a standard laptop and docking station.", impact: "low", urgency: "medium", requester: { kind: "employee", employeeId: ids.payroll }, channel: "phone" });

  // 10. approvals (Release 2): an access request waiting for the requester's manager, and one already approved
  await open(employee, "approval-pending", { type: "service_request", categoryId: cat.access, subject: "Access to the procurement system", description: "I need read access to the procurement system to check purchase orders.", impact: "low", urgency: "low" });
  await open(employee, "approval-done", { type: "service_request", categoryId: cat.access, subject: "Access to the shared Finance calendar", description: "Please add me to the Finance team calendar.", impact: "low", urgency: "low" });
  const approvals = await db.approval.findMany({ where: { state: "pending", approverEmployeeId: ids.manager }, include: { ticket: { select: { subject: true } } } });
  const toApprove = approvals.find((a) => a.ticket.subject.includes("Finance calendar"));
  if (toApprove) await decideApproval({ db }, manager, toApprove.id, { decision: "approved", comment: "Approved for the Finance calendar." });

  // SLA clocks: flag anything already past its target (ticket 7) exactly as the scheduled job would
  const sla = await evaluateSla(db, new Date());
  log(`sla: ${JSON.stringify(sla)}`);

  // ---------- change management (Release 2) ----------
  await setCab({ db }, admin, { employeeIds: [ids.manager, ids.admin, ids.agent] });
  const day = 24 * HOUR;
  const at = (ms: number) => new Date(Date.now() + ms);
  const std = await createChange({ db }, agent, { type: "standard", risk: "low", impact: "low", title: "Monthly operating system patching", description: "Apply the approved monthly patches to office laptops.", plannedStart: at(3 * day), plannedEnd: at(3 * day + 4 * HOUR), assignmentGroupId: infra, ownerEmployeeId: ids.infra });
  const submitted = await transitionChange({ db }, agent, std.reference, { version: 0, to: "submitted" });
  await transitionChange({ db }, agent, std.reference, { version: submitted.version, to: "scheduled" });
  const normal = await createChange({ db }, agent, { type: "normal", risk: "medium", impact: "medium", title: "Replace the branch office firewall", description: "Replace the end-of-life firewall at the branch office.", implementationPlan: "Install the new firewall in parallel, move the links one by one during the change window.", backoutPlan: "Move the links back to the old firewall, which stays powered on for a week.", testPlan: "Check internet, VPN and phone service from the branch after each step.", plannedStart: at(7 * day), plannedEnd: at(7 * day + 3 * HOUR), assignmentGroupId: network, ownerEmployeeId: ids.network });
  await transitionChange({ db }, agent, normal.reference, { version: 0, to: "submitted" }); // waits for the CAB: manager and admin can vote
  const approved = await createChange({ db }, agent, { type: "normal", risk: "low", impact: "low", title: "Upgrade the e-mail archive server", description: "Move the e-mail archive to the new storage array.", implementationPlan: "Copy the archive, switch the mount point, verify.", backoutPlan: "Switch the mount point back.", plannedStart: at(10 * day), plannedEnd: at(10 * day + 2 * HOUR), assignmentGroupId: apps, ownerEmployeeId: ids.apps });
  await transitionChange({ db }, agent, approved.reference, { version: 0, to: "submitted" });
  await decideChange({ db }, manager, approved.reference, { decision: "approved" });
  await decideChange({ db }, admin, approved.reference, { decision: "approved", comment: "Low risk, good back-out." });

  // ---------- knowledge base ----------
  const articles: [string, string, "employees" | "agents", string, boolean][] = [
    ["How to connect to the office VPN", "1. Open the VPN client from the Start menu.\n2. Choose the 'Office' profile.\n3. Sign in with your work account and approve the prompt on your phone.\n\nIf it fails twice, raise a Network ticket.", "employees", cat.network, true],
    ["Reset your Outlook profile", "When Outlook keeps asking for your password:\n1. Close Outlook.\n2. Open Control Panel > Mail > Show Profiles.\n3. Add a new profile and set it as default.\n4. Start Outlook again.", "employees", cat.email, true],
    ["Requesting access to a business system", "Raise a service request in the Access category. Your manager approves it in the portal before IT grants access.", "employees", cat.access, true],
    ["Runbook: branch internet failover", "Internal runbook for the Network team: switch the branch router to the 4G backup link and notify the ISP.", "agents", cat.network, false],
  ];
  for (const [title, body, audience, categoryId, publish] of articles) {
    if (await db.knowledgeArticle.findFirst({ where: { title } })) continue;
    const a = await createArticle({ db }, agent, { title, body, audience, categoryId });
    if (publish) {
      await changeArticleStatus({ db }, agent, a.id, { version: 1, to: "in_review" });
      await changeArticleStatus({ db }, manager, a.id, { version: 1, to: "published" });
    }
  }

  // ---------- marker: written last, so an interrupted run starts again ----------
  await db.companySetting.upsert({
    where: { key: DEMO_SEED_MARKER },
    create: { key: DEMO_SEED_MARKER, value: { synthetic: true, version: 1, loadedAt: new Date().toISOString() } },
    update: {},
  });
  const counts = { tickets: await db.ticket.count(), employees: await db.employee.count(), changes: await db.changeRequest.count(), articles: await db.knowledgeArticle.count() };
  log(`demo data loaded: ${JSON.stringify(counts)}`);
  return { created: true };
}

async function main() {
  const check = checkLocalEnvironment(process.env);
  if (!check.ok) {
    console.error(`Refusing to load demo data: this is not the approved local environment (${check.problems.join(", ")}).`);
    console.error("The demo seed only runs with APP_ENV=local against the local itsm_dev database on localhost.");
    process.exit(2);
  }
  const { assertSafeDatabase } = await import("../src/platform/db/guards");
  const { KNOWN_MIGRATIONS } = await import("../src/platform/db/knownMigrations");
  const prisma = new PrismaClient();
  try {
    await assertSafeDatabase(prisma, KNOWN_MIGRATIONS);
    await seedDemo(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && /seed-demo\.[cm]?[jt]s$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
