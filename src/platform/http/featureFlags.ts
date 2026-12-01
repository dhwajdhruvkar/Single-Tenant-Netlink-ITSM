import { loadConfig } from "@/platform/config/env";
import { NotFoundError } from "@/platform/errors";

/** A switched-off Release 2 feature does not exist as far as the outside world can tell: its API answers 404. */
export function assertChangesEnabled(): void {
  if (!loadConfig().CHANGES_ENABLED) throw new NotFoundError();
}
