import NextAuth, { type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { authConfig } from "@/auth.config";
import { readEntraClaims } from "@/modules/identity/claims";
import { DEMO_PERSONAS } from "@/modules/identity/demoPersonas";
import { demoSignIn, endDemoSession } from "@/modules/identity/demoSignIn";
import { handleSignIn, recordSignInDenied } from "@/modules/identity/signInService";
import { writeAudit } from "@/modules/audit/auditWriter";
import { loadConfig } from "@/platform/config/env";
import { prisma } from "@/platform/db/prisma";
import { checkLocalRequest, demoAuthEnabled } from "@/platform/localOnly";
import { logger } from "@/platform/logging/logger";

export const DEMO_PROVIDER_ID = "local-demo";
const DEMO_OIDS = new Set(DEMO_PERSONAS.map((p) => p.oid));

/**
 * Which sign-in this process offers. Microsoft Entra ID is the only sign-in for staging and production. The synthetic demo personas are
 * offered only when AUTH_MODE=demo AND every local-only check passes (src/platform/localOnly.ts); otherwise they do not exist.
 */
export function signInMethods(): { entra: boolean; demo: boolean } {
  const cfg = loadConfig();
  return { entra: Boolean(cfg.ENTRA_TENANT_ID && cfg.ENTRA_CLIENT_ID && cfg.ENTRA_CLIENT_SECRET && cfg.AUTH_SECRET), demo: cfg.AUTH_MODE === "demo" && demoAuthEnabled() };
}

// Lazy initialisation: configuration is read per request, so `next build` does not need Entra settings.
export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const cfg = loadConfig();
  const methods = signInMethods();
  if (cfg.AUTH_MODE === "demo" && !methods.demo) {
    // fail closed: a demo configuration outside the approved local environment offers no sign-in at all
    throw new Error("AUTH_MODE=demo is only allowed on a local machine (APP_ENV=local, loopback, local itsm_dev database). Sign-in is disabled.");
  }
  if (!methods.entra && !methods.demo) {
    throw new Error("Entra sign-in is not configured: set ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_CLIENT_SECRET and AUTH_SECRET.");
  }
  const tenantId = cfg.ENTRA_TENANT_ID ?? "";
  const mapping = {
    agent: cfg.ENTRA_ROLE_AGENT,
    manager: cfg.ENTRA_ROLE_MANAGER,
    admin: cfg.ENTRA_ROLE_ADMIN,
    submitter: cfg.ENTRA_ROLE_SUBMITTER,
  };

  const providers: NextAuthConfig["providers"] = [];
  if (methods.entra) {
    providers.push(
      MicrosoftEntraID({
        clientId: cfg.ENTRA_CLIENT_ID,
        clientSecret: cfg.ENTRA_CLIENT_SECRET,
        issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
        authorization: { params: { scope: "openid profile email User.Read" } },
        // The stock provider downloads the profile photo from Graph. We never fetch or store photos.
        profile: (profile) => ({ id: String(profile.oid ?? profile.sub), name: profile.name, email: profile.email ?? null, image: null }),
      }),
    );
  }
  if (methods.demo) {
    providers.push(
      Credentials({
        id: DEMO_PROVIDER_ID,
        name: "Local demo",
        // Only a persona KEY and the shared demo password are accepted. Roles, ids and e-mail addresses are never read from the browser.
        credentials: { persona: {}, password: {} },
        async authorize(credentials, request) {
          try {
            const result = await demoSignIn(prisma, { persona: credentials?.persona, password: credentials?.password, requestOk: checkLocalRequest(request.headers).ok });
            if (!result.allowed) return null;
            return { id: result.employeeId, uaid: result.userAccountId, eid: result.employeeId, sv: result.sessionVersion };
          } catch (err) {
            logger.error("demo sign-in failed", { error: err });
            return null;
          }
        },
      }),
    );
  }

  return {
    ...authConfig,
    secret: cfg.AUTH_SECRET,
    trustHost: cfg.AUTH_TRUST_HOST,
    session: { strategy: "jwt", maxAge: cfg.SESSION_MAX_AGE_HOURS * 3600, updateAge: 3600 },
    providers,
    callbacks: {
      ...authConfig.callbacks,
      async signIn({ user, profile, account }) {
        // The demo provider already did every check in authorize(); it never reaches the Entra claim path below.
        if (account?.provider === DEMO_PROVIDER_ID) return methods.demo && Boolean(user.uaid);
        try {
          const parsed = readEntraClaims(profile as Record<string, unknown> | undefined, tenantId);
          if (!parsed.ok) {
            await recordSignInDenied(prisma, parsed.reason);
            return `/access-denied?reason=${parsed.reason}`;
          }
          const result = await handleSignIn(prisma, parsed.claims, mapping);
          if (!result.allowed) return `/access-denied?reason=${result.reason}`;
          user.uaid = result.userAccountId;
          user.eid = result.employeeId;
          user.sv = result.sessionVersion;
          return true;
        } catch (err) {
          logger.error("sign-in failed", { error: err });
          return "/access-denied?reason=sign_in_failed";
        }
      },
    },
    events: {
      async signOut(message) {
        const token = "token" in message ? message.token : null;
        try {
          await writeAudit(prisma, {
            action: "auth.signout",
            actorType: "user",
            actorEmployeeId: token?.eid ?? null,
            entityType: "user_account",
            entityId: token?.uaid ?? null,
          });
          if (methods.demo && token?.uaid && token.eid) {
            const emp = await prisma.employee.findUnique({ where: { id: token.eid }, select: { entraObjectId: true } });
            if (emp && DEMO_OIDS.has(emp.entraObjectId)) await endDemoSession(prisma, token.uaid);
          }
        } catch (err) {
          logger.error("could not audit sign-out", { error: err });
        }
      },
    },
  };
});
