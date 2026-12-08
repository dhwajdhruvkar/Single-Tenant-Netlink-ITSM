import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// File store for the local demo providers. Outbound mail and Teams posts are written here instead of being sent; inbound test mail is read
// from here instead of a real mailbox. Everything stays under LOCAL_CAPTURE_DIR (default ./.local/capture, which git ignores).

export type CaptureKind = "mail" | "teams" | "inbox";

export interface CaptureFile<T> {
  file: string;
  data: T;
}

const SAFE_NAME = /^[0-9A-Za-z_.-]{1,120}\.json$/;

export function captureDir(root: string, kind: CaptureKind): string {
  return path.resolve(root, kind);
}

/** Writes one JSON file and returns its name. Names sort by time. */
export async function writeCapture(root: string, kind: CaptureKind, data: unknown): Promise<string> {
  const dir = captureDir(root, kind);
  await mkdir(dir, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}.json`;
  await writeFile(path.join(dir, name), JSON.stringify(data, null, 2), { encoding: "utf8", flag: "wx" });
  return name;
}

/** Newest first. Unreadable files are skipped. */
export async function listCaptures<T>(root: string, kind: CaptureKind, limit = 50, opts: { oldestFirst?: boolean } = {}): Promise<CaptureFile<T>[]> {
  const dir = captureDir(root, kind);
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => SAFE_NAME.test(n)).sort();
  } catch {
    return [];
  }
  if (!opts.oldestFirst) names.reverse();
  const out: CaptureFile<T>[] = [];
  for (const file of names.slice(0, limit)) {
    try {
      out.push({ file, data: JSON.parse(await readFile(path.join(dir, file), "utf8")) as T });
    } catch {
      // a half-written or hand-edited file: skip it
    }
  }
  return out;
}

/** Moves an inbox file to inbox/processed so it is read once. Only plain file names from listCaptures are accepted. */
export async function archiveInboxFile(root: string, file: string): Promise<void> {
  if (!SAFE_NAME.test(file)) throw new Error("invalid capture file name");
  const dir = captureDir(root, "inbox");
  await mkdir(path.join(dir, "processed"), { recursive: true });
  await rename(path.join(dir, file), path.join(dir, "processed", file));
}
