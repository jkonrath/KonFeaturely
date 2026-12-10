import { and, eq, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { accounts } from "@/db/schema";
import { getAuth } from "./auth";
import { allowedGithubIds } from "./config";

/** The signed-in user for the current request, or null. For server components and actions. */
export async function currentUser() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session || !(await mayStaySignedIn(session.user.id))) return null;
  return { id: session.user.id, email: session.user.email, name: session.user.name || null };
}

/**
 * While ALLOWED_GITHUB_IDS is set, a session only counts if its user has one of
 * those GitHub accounts linked. That also shuts out anyone who signed in before
 * the list was set, instead of waiting for their session to expire.
 */
export async function mayStaySignedIn(userId: string) {
  const allowed = allowedGithubIds();
  if (!allowed) return true;
  const [linked] = await getDb()
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "github"), inArray(accounts.accountId, [...allowed])))
    .limit(1);
  return Boolean(linked);
}

/** A same-site path to return to after sign-in. Anything else becomes the fallback. */
export function safeNext(next: string | string[] | undefined, fallback = "/welcome") {
  const path = Array.isArray(next) ? next[0] : next;
  return path && /^\/(?![/\\])/.test(path) ? path : fallback;
}

/** The signed-in user, or a redirect to the sign-in page that comes back to `next`. */
export async function requireUser(next: string) {
  return (await currentUser()) ?? redirect(`/sign-in?next=${encodeURIComponent(next)}`);
}

export async function signOut() {
  "use server";
  await getAuth().api.signOut({ headers: await headers() });
  redirect("/");
}
