// Local demo only: drop a test e-mail into the sandboxed support inbox (LOCAL_CAPTURE_DIR/inbox). The worker's email-intake job turns it into
// a ticket (or a reply, when the subject contains a reference such as INC0000001) exactly as it would for real mail. Nothing is sent anywhere.
//
//   npm run demo:mail                                     a new ticket from the Employee persona
//   npm run demo:mail -- --subject "RE: INC0000003" --body "It works now, thanks"
//   npm run demo:mail -- --from someone@unknown.invalid   an unknown sender: held for an agent to review
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def;
};

let captureDir = "./.local/capture";
const envFile = join(root, ".env.local");
if (existsSync(envFile)) {
  const m = /^\s*LOCAL_CAPTURE_DIR\s*=\s*(.+?)\s*$/m.exec(readFileSync(envFile, "utf8"));
  if (m) captureDir = m[1].replace(/^["']|["']$/g, "");
}
const inbox = resolve(root, captureDir, "inbox");
mkdirSync(inbox, { recursive: true });

const message = {
  from: opt("from", "elena.example@netlink-demo.example.invalid"),
  fromName: opt("name", undefined),
  subject: opt("subject", "Printer on the 2nd floor is jammed"),
  body: opt("body", "Hello IT,\n\nThe printer next to the kitchen on the 2nd floor shows a paper jam and nothing prints.\n\nThanks"),
  receivedAt: new Date().toISOString(),
};
const file = join(inbox, `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}.json`);
writeFileSync(file, JSON.stringify(message, null, 2), { flag: "wx" });
console.log(`Test e-mail from ${message.from} placed in the local support inbox. The worker picks it up within a few minutes (email intake runs on a schedule).`);
