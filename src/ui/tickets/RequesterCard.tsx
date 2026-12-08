// Read-only requester details. It renders text only: there is deliberately no input, select or hidden field here, so the
// requester can never be edited or submitted from the browser.

export interface RequesterProfile {
  displayName: string;
  mail: string | null;
  department: string | null;
  jobTitle: string | null;
  officeLocation: string | null;
}

const MISSING = "Not provided in directory";

function Row({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex gap-2 py-0.5 text-sm">
      <dt className="w-24 shrink-0 text-muted">{label}</dt>
      <dd className={value ? "text-ink" : "italic text-muted-soft"}>{value ?? MISSING}</dd>
    </div>
  );
}

export function RequesterCard({ profile, title = "Requester" }: { profile: RequesterProfile; title?: string }) {
  return (
    <section aria-label={title} className="rounded-md border border-line bg-surface-2 p-3" data-testid="requester-card">
      <h2 className="section-title" style={{ margin: "0 0 8px" }}>{title}</h2>
      <p className="mt-1 text-base font-medium text-ink">{profile.displayName}</p>
      <dl className="mt-1">
        <Row label="Email" value={profile.mail} />
        <Row label="Department" value={profile.department} />
        <Row label="Job title" value={profile.jobTitle} />
        <Row label="Office" value={profile.officeLocation} />
      </dl>
    </section>
  );
}
