import { GraphClient } from "@/modules/directory/graph/graphClient";
import { getGraphToken } from "@/modules/directory/graph/token";
import { GraphMailbox } from "@/modules/intake/graphMailbox";
import { LocalMailbox } from "@/modules/intake/localMailbox";
import type { IntakeDeps } from "@/modules/intake/service";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { getAttachmentDeps } from "@/platform/storage";

/** The pieces email intake needs, or null when it is switched off or the Graph settings are incomplete (the job then logs that and does nothing). */
export function getIntakeDeps(): IntakeDeps | null {
  const cfg = loadConfig();
  if (cfg.EMAIL_INTAKE_ENABLED && cfg.EMAIL_INTAKE_PROVIDER === "local" && cfg.SUPPORT_MAILBOX) {
    // local demo only: the "mailbox" is the LOCAL_CAPTURE_DIR/inbox folder
    return { db: prisma, mailbox: new LocalMailbox(cfg.LOCAL_CAPTURE_DIR), ownMailbox: cfg.SUPPORT_MAILBOX, attachments: undefined, approvals: { enabled: cfg.APPROVALS_ENABLED } };
  }
  if (!cfg.EMAIL_INTAKE_ENABLED || !cfg.SUPPORT_MAILBOX || !cfg.GRAPH_TENANT_ID || !cfg.GRAPH_CLIENT_ID || !cfg.GRAPH_CLIENT_SECRET) return null;
  const creds = { tenantId: cfg.GRAPH_TENANT_ID, clientId: cfg.GRAPH_CLIENT_ID, clientSecret: cfg.GRAPH_CLIENT_SECRET };
  let attachments: IntakeDeps["attachments"];
  try { attachments = getAttachmentDeps(); } catch { attachments = undefined; } // attachments switched off: mail attachments are ignored
  return { db: prisma, mailbox: new GraphMailbox(new GraphClient({ getToken: () => getGraphToken(creds) }), cfg.SUPPORT_MAILBOX), ownMailbox: cfg.SUPPORT_MAILBOX, attachments, approvals: { enabled: cfg.APPROVALS_ENABLED } };
}
