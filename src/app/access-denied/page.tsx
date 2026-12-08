import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { EmptyState } from "@/ui/ds/display";

export const dynamic = "force-dynamic";

// Reasons are intentionally generic: the page must not reveal whether a given person exists or why exactly they were refused.
const MESSAGES: Record<string, string> = {
  tenant_mismatch: "Only Netlink accounts can use this application.",
  account_disabled: "Your access to this application has been disabled. Contact the IT service desk.",
  directory_disabled: "Your account is disabled. Contact the IT service desk.",
  directory_removed: "Your account was not found in the company directory. Contact the IT service desk.",
  not_eligible: "This account type cannot use the application. Contact the IT service desk.",
};
const FALLBACK = "We could not sign you in. Try again, or contact the IT service desk if the problem continues.";

export default async function AccessDeniedPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  const message = (reason && MESSAGES[reason]) || FALLBACK;
  return (
    <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "2rem 1rem", background: "var(--bg)" }}>
      <div className="panel anim-fade-up" style={{ width: "100%", maxWidth: 420 }}>
        <EmptyState
          headingLevel={1}
          icon={<ShieldAlert size={24} strokeWidth={1.6} />}
          title="Access denied"
          description={message}
          action={<Link href="/signin" className="btn btn-primary">Back to sign in</Link>}
        />
      </div>
    </main>
  );
}
