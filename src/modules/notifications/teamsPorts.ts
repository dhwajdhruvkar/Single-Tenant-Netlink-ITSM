// Teams notification port (Release 2, 15.5). Core logic never calls Teams directly; providers live in ./providers and the choice is made by
// TEAMS_NOTIFICATIONS_ENABLED in the composition root (src/platform/teams.ts).

export interface TeamsMessage {
  title: string;
  /** label / value pairs shown under the title */
  facts: [string, string][];
  /** optional extra line (plain text) */
  text?: string;
  linkTitle: string;
  linkUrl: string;
}

export interface TeamsNotifier {
  readonly provider: "noop" | "webhook" | "capture";
  /** Throws on failure so the job runner can retry with backoff. The webhook URL is a credential and must never appear in an error. */
  post(webhookUrl: string, message: TeamsMessage): Promise<void>;
}

export class TeamsNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TeamsNotConfiguredError";
  }
}
