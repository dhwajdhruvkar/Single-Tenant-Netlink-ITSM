import type { AppRole } from "./roleMapping";

// The fixed, synthetic people who may use demo sign-in (AUTH_MODE=demo, local only). Nobody else can: the sign-in form sends only a persona
// key from this list, never an e-mail, object id or role. The object ids are made up and cannot collide with a real Entra tenant's users in
// practice; the addresses use the reserved .invalid top-level domain, so no mail can ever be delivered to them.

export const DEMO_EMAIL_DOMAIN = "netlink-demo.example.invalid";

export interface DemoPersona {
  key: "employee" | "submitter" | "agent" | "manager" | "admin";
  role: AppRole;
  oid: string;
  givenName: string;
  surname: string;
  jobTitle: string;
  department: string;
  /** what this persona is for in the demo */
  blurb: string;
}

export const DEMO_PERSONAS: readonly DemoPersona[] = [
  { key: "employee", role: "employee", oid: "0de30000-0000-4000-8000-000000000001", givenName: "Elena", surname: "Example", jobTitle: "Accounts Assistant", department: "Finance", blurb: "Raises and follows their own tickets" },
  { key: "submitter", role: "submitter", oid: "0de30000-0000-4000-8000-000000000002", givenName: "Sam", surname: "Submitter", jobTitle: "Office Coordinator", department: "Operations", blurb: "Raises tickets for colleagues" },
  { key: "agent", role: "agent", oid: "0de30000-0000-4000-8000-000000000003", givenName: "Alex", surname: "Agent", jobTitle: "Service Desk Analyst", department: "IT", blurb: "Works the Service Desk queue" },
  { key: "manager", role: "manager", oid: "0de30000-0000-4000-8000-000000000004", givenName: "Morgan", surname: "Manager", jobTitle: "IT Service Manager", department: "IT", blurb: "Oversees queues, SLAs and reports" },
  { key: "admin", role: "admin", oid: "0de30000-0000-4000-8000-000000000005", givenName: "Ada", surname: "Admin", jobTitle: "ITSM Administrator", department: "IT", blurb: "Configures groups, categories and SLAs" },
] as const;

export const DEMO_PERSONA_KEYS = DEMO_PERSONAS.map((p) => p.key);

export function findDemoPersona(key: unknown): DemoPersona | null {
  if (typeof key !== "string") return null;
  return DEMO_PERSONAS.find((p) => p.key === key) ?? null;
}

export const demoDisplayName = (p: Pick<DemoPersona, "givenName" | "surname">) => `${p.givenName} ${p.surname} (Demo)`;
export const demoEmail = (p: Pick<DemoPersona, "givenName" | "surname">) => `${p.givenName}.${p.surname}@${DEMO_EMAIL_DOMAIN}`.toLowerCase();
