import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { can } from "@/modules/identity/permissions";
import { listCaptures } from "@/modules/local/captureStore";
import type { TeamsMessage } from "@/modules/notifications/teamsPorts";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { getPageActor } from "@/platform/http/pageActor";
import { checkLocalEnvironment, checkLocalRequest, localOnlySettingsRequested } from "@/platform/localOnly";
import { AppShell } from "@/ui/AppShell";
import { Forbidden } from "@/ui/Forbidden";
import { Card, PageHeader } from "@/ui/primitives";

export const dynamic = "force-dynamic";

interface MailCapture { capturedAt: string; to: string; subject: string; text: string }
interface TeamsCapture { capturedAt: string; channel: string; message: TeamsMessage }

// Local demo only: what the sandboxed mail and Teams providers captured, and the notification jobs (with failures and retries).
// Anywhere else this page does not exist (404), whoever asks.
export default async function LocalDemoPage() {
  const cfg = loadConfig();
  if (!localOnlySettingsRequested(cfg) || !checkLocalEnvironment().ok || !checkLocalRequest(await headers()).ok) notFound();
  const actor = await getPageActor();
  if (!actor) redirect("/signin?callbackUrl=/admin/local-demo");
  if (!can(actor.role, "config.manage")) return <Forbidden />;

  const [mail, teams, inbox, jobs] = await Promise.all([
    listCaptures<MailCapture>(cfg.LOCAL_CAPTURE_DIR, "mail", 30),
    listCaptures<TeamsCapture>(cfg.LOCAL_CAPTURE_DIR, "teams", 30),
    listCaptures<{ from: string; subject: string }>(cfg.LOCAL_CAPTURE_DIR, "inbox", 30),
    prisma.job.findMany({ where: { kind: { startsWith: "notify." } }, orderBy: { createdAt: "desc" }, take: 40, select: { id: true, kind: true, status: true, attempts: true, maxAttempts: true, lastError: true, createdAt: true, runAfter: true } }),
  ]);
  const when = (iso: string | Date) => new Date(iso).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" });

  return (
    <AppShell>
      <PageHeader title="Local demo: sandboxed messages" description="Nothing here left this computer. Mail and Teams posts are written to files instead of being sent." />
      <div className="space-y-4">
        <Card>
          <h2 className="section-title" style={{ margin: "0 0 8px" }}>Settings</h2>
          <ul className="mt-2 text-sm">
            <li>Outbound e-mail: <strong>{cfg.EMAIL_PROVIDER}</strong></li>
            <li>Teams: <strong>{cfg.TEAMS_NOTIFICATIONS_ENABLED ? cfg.TEAMS_PROVIDER : "off"}</strong></li>
            <li>E-mail intake: <strong>{cfg.EMAIL_INTAKE_ENABLED ? `${cfg.EMAIL_INTAKE_PROVIDER} folder (${cfg.SUPPORT_MAILBOX ?? "no address"})` : "off"}</strong></li>
            <li>Directory: <strong>{cfg.DIRECTORY_PROVIDER}</strong></li>
            <li>Attachments: <strong>{cfg.STORAGE_PROVIDER}</strong> storage, files are not virus-scanned locally</li>
          </ul>
          <p className="mt-2 text-xs text-muted">To send a test e-mail into the support mailbox run <code>npm run demo:mail</code> (see docs/demo/local-demo.md). Addresses containing <code>+fail@</code> fail on purpose so retries can be shown.</p>
        </Card>

        <Card>
          <h2 className="section-title" style={{ margin: "0 0 8px" }}>Captured e-mail ({mail.length})</h2>
          {mail.length === 0 ? <p className="mt-2 text-sm text-muted">No e-mail captured yet.</p> : (
            <ul className="mt-2 divide-y text-sm">
              {mail.map((m) => (
                <li key={m.file} className="py-2">
                  <div className="font-medium">{m.data.subject}</div>
                  <div className="text-xs text-muted">to {m.data.to} at {when(m.data.capturedAt)}</div>
                  <details className="mt-1"><summary className="cursor-pointer text-xs text-link">Show text</summary><pre className="mt-1 whitespace-pre-wrap text-xs">{m.data.text}</pre></details>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <h2 className="section-title" style={{ margin: "0 0 8px" }}>Captured Teams posts ({teams.length})</h2>
          {teams.length === 0 ? <p className="mt-2 text-sm text-muted">No Teams posts captured yet.</p> : (
            <ul className="mt-2 divide-y text-sm">
              {teams.map((t) => (
                <li key={t.file} className="py-2">
                  <div className="font-medium">{t.data.message.title}</div>
                  <div className="text-xs text-muted">channel {t.data.channel} at {when(t.data.capturedAt)}</div>
                  <ul className="mt-1 text-xs">{t.data.message.facts.map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <h2 className="section-title" style={{ margin: "0 0 8px" }}>Test mail waiting in the support inbox ({inbox.length})</h2>
          {inbox.length === 0 ? <p className="mt-2 text-sm text-muted">The inbox folder is empty (the worker turns messages into tickets every few minutes).</p> : (
            <ul className="mt-2 text-sm">{inbox.map((i) => <li key={i.file}>{i.data.from}: {i.data.subject}</li>)}</ul>
          )}
        </Card>

        <Card>
          <h2 className="section-title" style={{ margin: "0 0 8px" }}>Notification jobs</h2>
          <table className="mt-2 w-full text-left text-xs">
            <thead><tr><th>Kind</th><th>Status</th><th>Attempts</th><th>Created</th><th>Next try</th><th>Last error</th></tr></thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id} className="border-t">
                  <td>{j.kind}</td><td>{j.status}</td><td>{j.attempts}/{j.maxAttempts}</td><td>{when(j.createdAt)}</td><td>{j.status === "queued" ? when(j.runAfter) : ""}</td><td className="max-w-xs truncate">{j.lastError ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </AppShell>
  );
}
