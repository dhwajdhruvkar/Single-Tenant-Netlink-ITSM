import { GraphClient } from "@/modules/directory/graph/graphClient";
import { GraphDirectoryProvider } from "@/modules/directory/graph/graphDirectoryProvider";
import { getGraphToken } from "@/modules/directory/graph/token";
import type { DirectoryProvider } from "@/modules/directory/ports";
import { parseUpnPrefixes, type EligibilityConfig } from "@/modules/directory/eligibility";
import { LocalDirectoryProvider } from "@/modules/local/demoDirectory";
import { loadConfig } from "@/platform/config/env";

// Composition root for the directory port. Graph in every real environment; the synthetic directory only for the local demo
// (DIRECTORY_PROVIDER=local, refused outside APP_ENV=local). The test fake is never wired here.

export function getDirectoryProvider(): DirectoryProvider | null {
  const cfg = loadConfig();
  if (cfg.DIRECTORY_PROVIDER === "local") return new LocalDirectoryProvider();
  if (!cfg.GRAPH_TENANT_ID || !cfg.GRAPH_CLIENT_ID || !cfg.GRAPH_CLIENT_SECRET) return null;
  const creds = { tenantId: cfg.GRAPH_TENANT_ID, clientId: cfg.GRAPH_CLIENT_ID, clientSecret: cfg.GRAPH_CLIENT_SECRET };
  return new GraphDirectoryProvider(new GraphClient({ getToken: () => getGraphToken(creds) }));
}

export function getEligibilityConfig(): EligibilityConfig {
  const cfg = loadConfig();
  return { companyName: cfg.DIRECTORY_ELIGIBILITY_COMPANY_NAME, excludeUpnPrefixes: parseUpnPrefixes(cfg.DIRECTORY_ELIGIBILITY_EXCLUDE_UPN_PREFIXES) };
}
