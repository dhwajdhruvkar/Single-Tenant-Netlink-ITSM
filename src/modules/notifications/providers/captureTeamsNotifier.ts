import { writeCapture } from "@/modules/local/captureStore";
import type { TeamsMessage, TeamsNotifier } from "../teamsPorts";

export const CAPTURE_PREFIX = "capture:";

/**
 * Local demo only (TEAMS_PROVIDER=capture): writes the card that would have been posted to LOCAL_CAPTURE_DIR/teams. No webhook is called.
 * In capture mode the composition root resolves a group's webhook setting to "capture:<SETTING_NAME>" so no real URL is ever needed or read.
 */
export class CaptureTeamsNotifier implements TeamsNotifier {
  readonly provider = "capture" as const;
  constructor(private readonly root: string) {}

  async post(webhookUrl: string, message: TeamsMessage): Promise<void> {
    if (!webhookUrl.startsWith(CAPTURE_PREFIX)) throw new Error("The capture notifier only accepts capture: targets.");
    await writeCapture(this.root, "teams", { capturedAt: new Date().toISOString(), channel: webhookUrl.slice(CAPTURE_PREFIX.length), message });
  }
}
