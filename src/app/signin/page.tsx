import { AuthError } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth, DEMO_PROVIDER_ID, signIn, signInMethods } from "@/auth";
import { DEMO_PERSONAS, demoDisplayName } from "@/modules/identity/demoPersonas";
import { safeRedirectPath } from "@/platform/http/safeRedirect";
import { checkLocalRequest } from "@/platform/localOnly";

export const dynamic = "force-dynamic";

function methodsOrNone() {
  try {
    return signInMethods();
  } catch {
    return { entra: false, demo: false }; // invalid configuration: offer nothing
  }
}

const FEATURES = [
  { title: "One place for every request", body: "Report a problem or ask for something, then follow it to the end." },
  { title: "Queues that respect your SLAs", body: "Triage, assignment and response targets the whole service desk can see." },
  { title: "Your Netlink account", body: "One Microsoft account for everything. Your role comes from the organisation, not from this page." },
];

const TINTS = [
  { bg: "var(--brand-100)", fg: "var(--brand-700)", border: "var(--brand-300)" },
  { bg: "var(--violet-bg)", fg: "var(--violet-fg)", border: "var(--violet-border)" },
  { bg: "var(--success-bg)", fg: "var(--success-fg)", border: "var(--success-border)" },
  { bg: "var(--warning-bg)", fg: "var(--warning-fg)", border: "var(--warning-border)" },
  { bg: "var(--pink-bg)", fg: "var(--pink-fg)", border: "var(--pink-border)" },
];

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");

function MicrosoftLogo() {
  return (
    <svg width="16" height="16" viewBox="0 0 21 21" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; signedOut?: string; error?: string }> }) {
  const params = await searchParams;
  const methods = methodsOrNone();
  // the demo form is only drawn for a browser on this machine; the server checks everything again on submit
  const demo = methods.demo && checkLocalRequest(await headers()).ok;
  const target = safeRedirectPath(params.callbackUrl);

  if (methods.entra || demo) {
    const session = await auth();
    if (session?.claims) redirect(target);
  }

  return (
    <div className="signin-shell">
      <aside className="signin-brand" aria-hidden>
        <div className="signin-brand-orbs">
          <span className="orb orb-a" />
          <span className="orb orb-b" />
          <span className="orb orb-c" />
        </div>
        <div className="signin-brand-inner">
          <div className="signin-logo">
            <div className="signin-logo-mark">N</div>
            <div>
              <div className="signin-logo-name">Netlink Support</div>
              <div className="signin-logo-tag">Enterprise Service Desk</div>
            </div>
          </div>
          <p className="signin-headline">
            The service desk your <span className="signin-headline-em">team already knows how to use.</span>
          </p>
          <p className="signin-lead">Requests, incidents, approvals and changes in one place, with clear ownership and response targets.</p>
          <ul className="signin-features">
            {FEATURES.map((f) => (
              <li key={f.title}>
                <span className="signin-feature-dot">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>
                </span>
                <div>
                  <div className="signin-feature-title">{f.title}</div>
                  <div className="signin-feature-body">{f.body}</div>
                </div>
              </li>
            ))}
          </ul>
          <div className="signin-brand-footer">
            <span className="signin-status-dot" />
            Netlink IT service management
          </div>
        </div>
      </aside>

      <main className="signin-main">
        <div className="signin-card anim-fade-up">
          <div className="signin-card-head">
            <h1 className="signin-card-title">Welcome back</h1>
            <p className="signin-card-sub">
              {methods.entra ? "Sign in with your Netlink Microsoft account." : demo ? "Pick a synthetic person to explore the local demo." : "Sign-in is not available here."}
            </p>
          </div>
          {params.signedOut ? <p className="signin-preview-notice" role="status">You have been signed out.</p> : null}

          {methods.entra ? (
            <form
              action={async () => {
                "use server";
                await signIn("microsoft-entra-id", { redirectTo: target });
              }}
            >
              <button type="submit" className="btn btn-primary signin-sso">
                <MicrosoftLogo />
                <span style={{ marginLeft: 10 }}>Sign in with Microsoft</span>
              </button>
            </form>
          ) : null}

          {demo ? (
            <section aria-labelledby="demo-heading">
              <div className="signin-divider"><span id="demo-heading">LOCAL DEMO SIGN-IN</span></div>
              <p role="note" className="signin-preview-notice" style={{ marginTop: 0 }}>
                Synthetic people and data on this computer only. Staging and production use Microsoft sign-in only. The password is
                DEMO_LOGIN_PASSWORD in your .env.local file.
              </p>
              {params.error ? <p role="alert" style={{ margin: "10px 0 0", fontSize: "0.82rem", color: "var(--danger-fg)" }}>Sign-in failed. Check the persona and password and try again.</p> : null}
              <form
                className="signin-form"
                action={async (form: FormData) => {
                  "use server";
                  try {
                    await signIn(DEMO_PROVIDER_ID, { persona: String(form.get("persona") ?? ""), password: String(form.get("password") ?? ""), redirectTo: target });
                  } catch (err) {
                    if (err instanceof AuthError) redirect(`/signin?error=demo${params.callbackUrl ? `&callbackUrl=${encodeURIComponent(target)}` : ""}`);
                    throw err; // Next.js redirects are thrown and must pass through
                  }
                }}
              >
                <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend className="signin-label" style={{ marginBottom: 8 }}>Persona</legend>
                  <div className="signin-personas stagger">
                    {DEMO_PERSONAS.map((p, i) => {
                      const tint = TINTS[i % TINTS.length];
                      const name = demoDisplayName(p);
                      return (
                        <label key={p.key} className="signin-persona hover-lift signin-persona-radio" title={p.blurb}>
                          <input type="radio" name="persona" value={p.key} required defaultChecked={p.key === "employee"} className="sr-only" />
                          <span className="signin-persona-avatar" style={{ background: tint.bg, color: tint.fg, borderColor: tint.border }}>{initials(name)}</span>
                          <span className="signin-persona-body">
                            <span className="signin-persona-name">{name}</span>
                            <span className="signin-persona-role">{p.role.charAt(0).toUpperCase() + p.role.slice(1)}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                <label className="signin-label" htmlFor="demo-password" style={{ marginTop: 14 }}>Demo password</label>
                <input id="demo-password" name="password" type="password" required autoComplete="off" minLength={16} className="input" placeholder="DEMO_LOGIN_PASSWORD" />
                <button type="submit" className="btn btn-primary signin-sso" style={{ marginTop: 12 }}>Sign in to the demo</button>
              </form>
            </section>
          ) : null}

          {!methods.entra && !demo ? <p role="alert" style={{ marginTop: 12, fontSize: "0.85rem", color: "var(--danger-fg)" }}>Sign-in is not configured for this environment.</p> : null}

          <p className="signin-legal">Access is limited to Netlink staff. Your activity is recorded for security and audit.</p>
        </div>
      </main>
    </div>
  );
}
