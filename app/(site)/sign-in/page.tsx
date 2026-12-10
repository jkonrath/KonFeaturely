import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { allowedGithubIds, signInMethods } from "@/auth/config";
import { currentUser, safeNext } from "@/auth/session";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in · KonFeaturely" };
export const dynamic = "force-dynamic";

/** What to tell someone whose GitHub sign-in came back with an error. */
function signInError(code: string | string[] | undefined) {
  if (!code) return null;
  if (code === "sign_in_closed") return "Sign-in is limited to invited accounts right now, and this GitHub account isn't one of them.";
  if (code === "access_denied") return "GitHub sign-in was canceled. Try again, or use another sign-in method.";
  if (code === "invalid_code") {
    return "GitHub didn't accept this site's sign-in request. That usually means the GitHub client secret in the site's settings is wrong. Try again, and if it keeps happening, the site's owner needs to check it.";
  }
  if (code === "state_mismatch" || code === "state_not_found" || code === "state_invalid") {
    return "That sign-in attempt expired or was started in another tab. Try again from this page.";
  }
  return "Sign-in didn't work. Try again.";
}

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string | string[]; error?: string | string[] }> }) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const error = signInError(params.error);
  if (await currentUser()) redirect(next);
  const methods = signInMethods();
  return (
    <main>
      <h1>Sign in to KonFeaturely</h1>
      {allowedGithubIds() ? (
        <p>Sign-in is limited to invited accounts right now. The API and sandboxes are still open to everyone.</p>
      ) : (
        <p>New here? Signing in creates your account. You can then claim a sandbox or start a new organization.</p>
      )}
      {error ? (
        <p role="alert" style={{ color: "#b00020" }}>
          {error}
        </p>
      ) : null}
      {methods.email || methods.github ? (
        <SignInForm next={next} email={methods.email} github={methods.github} />
      ) : (
        <p role="alert">Sign-in isn&apos;t set up on this deployment yet.</p>
      )}
    </main>
  );
}
