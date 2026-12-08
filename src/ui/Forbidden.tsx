import Link from "next/link";
import { Lock } from "lucide-react";
import { AppShell } from "@/ui/AppShell";
import { EmptyState } from "@/ui/ds/display";

/** Rendered (HTTP 200 page, no data) when a signed-in user opens a page their role does not allow. The server also enforces this in the API. */
export function Forbidden() {
  return (
    <AppShell>
      <section className="panel" style={{ maxWidth: 560, margin: "6vh auto 0" }}>
        <EmptyState
          headingLevel={1}
          icon={<Lock size={24} strokeWidth={1.6} />}
          title="You do not have access to this page"
          description="If you think this is a mistake, contact the IT service desk."
          action={<Link href="/" className="btn btn-ghost">Back to home</Link>}
        />
      </section>
    </AppShell>
  );
}
