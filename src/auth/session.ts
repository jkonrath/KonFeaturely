import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "./auth";

/** The signed-in user for the current request, or null. For server components and actions. */
export async function currentUser() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  return session ? { id: session.user.id, email: session.user.email, name: session.user.name || null } : null;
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
