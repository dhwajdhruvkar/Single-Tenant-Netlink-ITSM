import { logger } from "@/platform/logging/logger";
import type { TeamsMessage, TeamsNotifier } from "../teamsPorts";

/** Default: nothing is posted. Logs the fact (not the content or the URL). */
export class NoopTeamsNotifier implements TeamsNotifier {
  readonly provider = "noop" as const;
  async post(_url: string, message: TeamsMessage): Promise<void> {
    logger.info("teams message not posted (TEAMS_NOTIFICATIONS_ENABLED is off)", { titleLength: message.title.length });
  }
}
