import { writeCapture } from "@/modules/local/captureStore";
import type { MailSender, OutboundEmail } from "../ports";

/** Address pattern that makes the capture sender fail on purpose, so failures and retries can be shown in the demo (see docs/demo/local-demo.md). */
export const SIMULATED_FAILURE = /\+fail@/i;

/** Local demo only (EMAIL_PROVIDER=capture): writes each message to LOCAL_CAPTURE_DIR/mail instead of sending it. Never opens a network connection. */
export class CaptureMailSender implements MailSender {
  readonly provider = "capture" as const;
  constructor(private readonly root: string) {}

  async send(mail: OutboundEmail): Promise<void> {
    if (SIMULATED_FAILURE.test(mail.to)) throw new Error("Simulated delivery failure (local demo address contains +fail@).");
    await writeCapture(this.root, "mail", { capturedAt: new Date().toISOString(), to: mail.to, subject: mail.subject, text: mail.text, html: mail.html });
  }
}
