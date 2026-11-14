import { createHash } from "node:crypto";

// Settings for sign-in, read from the environment. Everything here has a safe
// fallback, so a deploy without the optional variables still builds and runs;
// the sign-in page just hides the methods that aren't set up.

/** The site's public URL, with no trailing slash. */
export function baseUrl(): string {
  const explicit = process.env.BETTER_AUTH_URL;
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
  if (process.env.BETTER_AUTH_SECRET) return process.env.BETTER_AUTH_SECRET;
  if (process.env.TURSO_AUTH_TOKEN) {
    return createHash("sha256").update(`konfeaturely-auth:${process.env.TURSO_AUTH_TOKEN}`).digest("hex");
  }
  if (process.env.VERCEL) throw new Error("Set BETTER_AUTH_SECRET (or TURSO_AUTH_TOKEN) for this Vercel environment.");
  return "local-development-secret-not-for-production";
}

export function githubCredentials() {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Which sign-in methods this deploy can offer. */
export function signInMethods() {
  return { email: emailEnabled(), github: githubCredentials() !== null };
}

/** Email works with a Resend key. Outside Vercel, emails are logged instead of sent. */
export function emailEnabled() {
  return Boolean(process.env.RESEND_API_KEY) || !process.env.VERCEL;
}
