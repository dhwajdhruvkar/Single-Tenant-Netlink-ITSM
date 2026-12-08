import { AuthError } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth, DEMO_PROVIDER_ID, signIn, signInMethods } from "@/auth";
import { DEMO_PERSONAS, demoDisplayName } from "@/modules/identity/demoPersonas";
import { safeRedirectPath } from "@/platform/http/safeRedirect";
import { checkLocalRequest } from "@/platform/localOnly";
import { Button, Card } from "@/ui/primitives";

export const dynamic = "force-dynamic";

function methodsOrNone() {
  try {
    return signInMethods();
  } catch {
    return { entra: false, demo: false }; // invalid configuration: offer nothing
  }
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
    <main className="mx-auto mt-24 max-w-sm p-4">
      <Card>
        <h1 className="text-xl font-semibold">Netlink ITSM</h1>
        {params.signedOut ? <p className="mt-2 text-sm text-gray-600">You have been signed out.</p> : null}
        {methods.entra ? (
          <form
            className="mt-4"
            action={async () => {
              "use server";
              await signIn("microsoft-entra-id", { redirectTo: target });
            }}
          >
            <Button type="submit">Sign in with Microsoft</Button>
          </form>
        ) : null}
        {demo ? (
          <section className="mt-4" aria-labelledby="demo-heading">
            <div role="note" className="rounded border border-amber-400 bg-amber-50 p-2 text-xs text-amber-900">
              <strong id="demo-heading">Local demo sign-in.</strong> Synthetic people and data on this computer only. Staging and production
              use Microsoft sign-in only. The password is DEMO_LOGIN_PASSWORD in your .env.local file.
            </div>
            {params.error ? <p role="alert" className="mt-2 text-sm text-red-700">Sign-in failed. Check the persona and password and try again.</p> : null}
            <form
              className="mt-3 space-y-3"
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
              <label className="block text-sm">
                <span className="font-medium">Persona</span>
                <select name="persona" required className="mt-1 block w-full rounded border p-2" defaultValue="employee">
                  {DEMO_PERSONAS.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.role.charAt(0).toUpperCase() + p.role.slice(1)}: {demoDisplayName(p)}, {p.blurb.toLowerCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="font-medium">Demo password</span>
                <input name="password" type="password" required autoComplete="off" minLength={16} className="mt-1 block w-full rounded border p-2" />
              </label>
              <Button type="submit">Sign in to the demo</Button>
            </form>
          </section>
        ) : null}
        {!methods.entra && !demo ? <p className="mt-4 text-sm text-red-700">Sign-in is not configured for this environment.</p> : null}
      </Card>
    </main>
  );
}
