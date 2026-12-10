import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { magicLink } from "better-auth/plugins/magic-link";
import { newId } from "@/api/ids";
import { getDb } from "@/db/client";
import { accounts, authRateLimits, sessions, users, verifications } from "@/db/schema";
import { sendSignInEmail } from "@/email/invitations";
import { allowedGithubIds, authSecret, baseUrl, githubCredentials, trustedOrigins } from "./config";

// Better Auth handles sign-in only: users, sessions, linked accounts, and the
// emailed sign-in link. Organizations, members, roles, and invitations are our
// own tables and code (src/auth/accounts.ts, src/auth/permissions.ts).

const ID_PREFIX: Record<string, string> = { user: "usr", session: "ses", account: "acc", verification: "ver", rateLimit: "arl" };

function createAuth() {
  const github = githubCredentials();
  return betterAuth({
    baseURL: baseUrl(),
    trustedOrigins: trustedOrigins(),
    secret: authSecret(),
    // Sign-in errors that can't be traced to a sign-in attempt (an expired or
    // unknown state) land on the sign-in page with ?error=, not Better Auth's
    // own error page.
    onAPIError: { errorURL: `${baseUrl()}/sign-in` },
    database: drizzleAdapter(getDb(), {
      provider: "sqlite",
      schema: { user: users, session: sessions, account: accounts, verification: verifications, rateLimit: authRateLimits },
    }),
    socialProviders: github ? { github } : {},
    // Someone who signs in with GitHub and with an email link is one user,
    // because GitHub only reports verified email addresses.
    account: { accountLinking: { enabled: true, trustedProviders: ["github"] } },
    // While ALLOWED_GITHUB_IDS is set, only those GitHub accounts get in. This
    // runs when a user is created, when GitHub is linked to an existing user,
    // and on every returning GitHub sign-in, with GitHub's fresh profile.
    user: {
      validateUserInfo: ({ source }) => {
        const allowed = allowedGithubIds();
        if (!allowed) return;
        const id = source.method === "oauth" && source.oauth?.providerId === "github" ? source.oauth.profile?.id : undefined;
        if (id === undefined || id === null || !allowed.has(String(id))) {
          return { error: "sign_in_closed", errorDescription: "Sign-in is limited to invited accounts right now." };
        }
      },
    },
    // Email sign-in is off while sign-in is limited, so no links go out.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (allowedGithubIds() && ctx.path.startsWith("/sign-in/magic-link")) {
          throw new APIError("FORBIDDEN", { code: "sign_in_closed", message: "Email sign-in is turned off right now." });
        }
      }),
    },
    plugins: [
      magicLink({
        expiresIn: 15 * 60,
        storeToken: "hashed",
        sendMagicLink: ({ email, url }) => sendSignInEmail(email, url),
      }),
      // Must be last: lets server actions set the session cookie.
      nextCookies(),
    ],
    // In-memory counters don't work across serverless instances.
    rateLimit: { enabled: !process.env.VITEST, storage: "database" },
    advanced: {
      database: { generateId: ({ model }) => newId(ID_PREFIX[model] ?? "id", 16) },
    },
  });
}

let auth: ReturnType<typeof createAuth> | undefined;

/** The Better Auth instance, created on first use like getDb(). */
export function getAuth() {
  return (auth ??= createAuth());
}
