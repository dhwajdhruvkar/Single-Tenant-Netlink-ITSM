import { DEMO_EMAIL_DOMAIN, DEMO_PERSONAS, demoDisplayName, demoEmail } from "@/modules/identity/demoPersonas";
import type { DeltaResult, DirectoryProvider, DirectoryUser } from "@/modules/directory/ports";

// Synthetic company directory for the local demo (DIRECTORY_PROVIDER=local). Every person is fictional; every address is on the reserved
// .invalid domain. The demo seed loads it through the normal directory sync (runFullSync), so eligibility rules and manager links are real.

export const DEMO_COMPANY = "Netlink Demo";

interface Person {
  oid: string;
  givenName: string;
  surname: string;
  jobTitle: string;
  department: string;
  office: string;
  manager?: string; // oid
  enabled?: boolean;
  upnPrefix?: string;
}

const oid = (n: number) => `0de30000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const persona = (key: string) => DEMO_PERSONAS.find((p) => p.key === key)!;

// 1..5 are the sign-in personas (demoPersonas.ts); 100+ are everyone else.
export const DEMO_OIDS = {
  ceo: oid(100),
  financeLead: oid(101),
  opsLead: oid(102),
  infraAgent: oid(110),
  networkAgent: oid(111),
  appsAgent: oid(112),
  deskAgent2: oid(113),
} as const;

const PEOPLE: Person[] = [
  { oid: DEMO_OIDS.ceo, givenName: "Charlie", surname: "Chief", jobTitle: "Managing Director", department: "Leadership", office: "Head Office" },
  { oid: DEMO_OIDS.financeLead, givenName: "Fiona", surname: "Finance", jobTitle: "Finance Lead", department: "Finance", office: "Head Office", manager: DEMO_OIDS.ceo },
  { oid: DEMO_OIDS.opsLead, givenName: "Oscar", surname: "Operations", jobTitle: "Operations Lead", department: "Operations", office: "Branch Office", manager: DEMO_OIDS.ceo },
  { ...fromPersona("employee"), office: "Head Office", manager: persona("manager").oid }, // so the manager persona approves their requests
  { ...fromPersona("submitter"), office: "Branch Office", manager: DEMO_OIDS.opsLead },
  { ...fromPersona("manager"), office: "Head Office", manager: DEMO_OIDS.ceo },
  { ...fromPersona("agent"), office: "Head Office", manager: persona("manager").oid },
  { ...fromPersona("admin"), office: "Head Office", manager: persona("manager").oid },
  { oid: DEMO_OIDS.infraAgent, givenName: "Ivy", surname: "Infra", jobTitle: "Infrastructure Engineer", department: "IT", office: "Head Office", manager: persona("manager").oid },
  { oid: DEMO_OIDS.networkAgent, givenName: "Neil", surname: "Network", jobTitle: "Network Engineer", department: "IT", office: "Branch Office", manager: persona("manager").oid },
  { oid: DEMO_OIDS.appsAgent, givenName: "Aria", surname: "Apps", jobTitle: "Application Analyst", department: "IT", office: "Remote", manager: persona("manager").oid },
  { oid: DEMO_OIDS.deskAgent2, givenName: "Dev", surname: "Desk", jobTitle: "Service Desk Analyst", department: "IT", office: "Branch Office", manager: persona("manager").oid },
  { oid: oid(120), givenName: "Hana", surname: "Humanres", jobTitle: "HR Advisor", department: "Human Resources", office: "Head Office", manager: DEMO_OIDS.ceo },
  { oid: oid(121), givenName: "Sol", surname: "Sales", jobTitle: "Account Executive", department: "Sales", office: "Remote", manager: DEMO_OIDS.opsLead },
  { oid: oid(122), givenName: "Pat", surname: "Payroll", jobTitle: "Payroll Officer", department: "Finance", office: "Head Office", manager: DEMO_OIDS.financeLead },
  { oid: oid(123), givenName: "Lee", surname: "Logistics", jobTitle: "Logistics Coordinator", department: "Operations", office: "Branch Office", manager: DEMO_OIDS.opsLead },
  // shown in the admin views as not eligible: a disabled leaver and a service account (excluded by the default "svc-" UPN prefix)
  { oid: oid(190), givenName: "Former", surname: "Staff", jobTitle: "Analyst", department: "Finance", office: "Head Office", enabled: false },
  { oid: oid(191), givenName: "Scanner", surname: "Service", jobTitle: "Service account", department: "IT", office: "Head Office", upnPrefix: "svc-scanner" },
];

function fromPersona(key: string): Person {
  const p = persona(key);
  return { oid: p.oid, givenName: p.givenName, surname: p.surname, jobTitle: p.jobTitle, department: p.department, office: "" };
}

function toUser(p: Person, i: number): DirectoryUser {
  const isPersona = DEMO_PERSONAS.some((d) => d.oid === p.oid);
  const mail = p.upnPrefix ? `${p.upnPrefix}@${DEMO_EMAIL_DOMAIN}` : demoEmail(p);
  return {
    oid: p.oid,
    displayName: isPersona ? demoDisplayName(p) : `${p.givenName} ${p.surname}`,
    givenName: p.givenName,
    surname: p.surname,
    mail,
    userPrincipalName: mail,
    employeeNumber: `DEMO${String(1000 + i)}`,
    jobTitle: p.jobTitle,
    department: p.department,
    officeLocation: p.office,
    businessPhone: null, // no phone numbers, even fake ones
    mobilePhone: null,
    accountEnabled: p.enabled !== false,
    userType: "Member",
    employeeType: "Employee",
    companyName: DEMO_COMPANY,
  };
}

export const DEMO_DIRECTORY: readonly DirectoryUser[] = PEOPLE.map(toUser);
const MANAGERS = new Map(PEOPLE.filter((p) => p.manager).map((p) => [p.oid, p.manager!]));

/** In-memory directory over the synthetic dataset. Makes no network calls. */
export class LocalDirectoryProvider implements DirectoryProvider {
  constructor(private readonly users: readonly DirectoryUser[] = DEMO_DIRECTORY) {}

  async getUser(id: string): Promise<DirectoryUser | null> {
    return this.users.find((u) => u.oid === id) ?? null;
  }

  async searchUsers(query: string, limit: number): Promise<DirectoryUser[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return this.users.filter((u) => u.displayName.toLowerCase().includes(q) || (u.mail ?? "").toLowerCase().includes(q)).slice(0, limit);
  }

  async delta(cursor: string | null): Promise<DeltaResult> {
    // the dataset never changes while the app runs: a full listing first, then "no changes"
    return { changes: cursor ? [] : this.users.map((user) => ({ kind: "upsert" as const, user })), cursor: "local-demo-directory-v1" };
  }

  async getManagerOid(id: string): Promise<string | null> {
    return MANAGERS.get(id) ?? null;
  }
}
