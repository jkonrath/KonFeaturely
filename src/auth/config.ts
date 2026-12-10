import { createHash } from "node:crypto";

// Settings for sign-in, read from the environment. Everything here has a safe
// fallback, so a deploy without the optional variables still builds and runs;
// the sign-in page just hides the methods that aren't set up.

/**
 * An environment variable with surrounding whitespace removed. Values pasted
 * into Vercel's dashboard can pick up a trailing newline or space, which breaks
 * secrets in ways that are hard to see (GitHub rejects the client secret).
 */
function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/** The site's public URL, with no trailing slash. */
export function baseUrl(): string {
  const explicit = env("BETTER_AUTH_URL");
  if (explicit) return explicit.replace(/\/+$/, "");
  // Vercel sets these. Production uses the stable domain; previews use their own URL.
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

/** Every URL this deploy can be opened at; Better Auth rejects requests from anywhere else. */
export function trustedOrigins(): string[] {
  const hosts = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL];
  return [baseUrl(), ...hosts.filter(Boolean).map((host) => `https://${host}`)];
}

/**
 * The key that signs session cookies. Set BETTER_AUTH_SECRET to choose one.
 * Without it, production derives one from the Turso token (already a secret),
 * so sign-in works with no extra setup; rotating that token signs everyone out.
 */
export function authSecret(): string {
  const explicit = env("BETTER_AUTH_SECRET");
  if (explicit) return explicit;
  if (process.env.TURSO_AUTH_TOKEN) {
    return createHash("sha256").update(`konfeaturely-auth:${process.env.TURSO_AUTH_TOKEN}`).digest("hex");
  }
  if (process.env.VERCEL) throw new Error("Set BETTER_AUTH_SECRET (or TURSO_AUTH_TOKEN) for this Vercel environment.");
  return "local-development-secret-not-for-production";
}

export function githubCredentials() {
  const clientId = env("GITHUB_CLIENT_ID");
  const clientSecret = env("GITHUB_CLIENT_SECRET");
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Which sign-in methods this deploy can offer. */
export function signInMethods() {
  return { email: emailEnabled(), github: githubCredentials() !== null };
}

/**
 * Email works with a Resend key. Outside Vercel, emails are logged instead of
 * sent. It's off while sign-in is limited to listed GitHub accounts.
 */
export function emailEnabled() {
  if (allowedGithubIds()) return false;
  return Boolean(env("RESEND_API_KEY")) || !process.env.VERCEL;
}

/**
 * The GitHub accounts allowed to sign in, by GitHub's numeric user ID, from
 * ALLOWED_GITHUB_IDS (comma- or space-separated). Null when it's unset, which
 * means anyone can sign in. When it's set, email sign-in is off, and only these
 * GitHub accounts can sign in or stay signed in. IDs are used instead of
 * usernames because a username can be renamed and then claimed by someone else.
 */
export function allowedGithubIds(): Set<string> | null {
  const raw = env("ALLOWED_GITHUB_IDS");
  if (!raw) return null;
  const ids = raw.split(/[\s,]+/).filter(Boolean);
  return ids.length ? new Set(ids) : null;
}
