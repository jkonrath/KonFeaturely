import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { acceptInvitation, findInvitation } from "@/auth/accounts";
import { currentUser, requireUser, signOut } from "@/auth/session";

export const metadata: Metadata = { title: "Invitation · KonFeaturely" };
export const dynamic = "force-dynamic";

const PROBLEMS = {
  accepted: "This invitation was already accepted.",
  revoked: "This invitation was revoked. Ask whoever invited you for a new one.",
  expired: "This invitation has expired. Ask whoever invited you for a new one.",
};

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const here = `/invite/${encodeURIComponent(token)}`;
  const found = await findInvitation(token);
  if (!found) {
    return (
      <main>
        <h1>Invitation not found</h1>
        <p>This invitation link isn&apos;t valid. Check that you copied the whole link.</p>
      </main>
    );
  }
  const { invitation, organization, status } = found;
  if (status !== "pending") {
    return (
      <main>
        <h1>Invitation to {organization.name}</h1>
        <p>{PROBLEMS[status]}</p>
        {status === "accepted" && <Link href="/app">Go to the dashboard</Link>}
      </main>
    );
  }

  const user = await currentUser();
  const rightUser = user?.email.toLowerCase() === invitation.email;

  async function accept() {
    "use server";
    const signedIn = await requireUser(here);
    const result = await acceptInvitation(signedIn, token);
    redirect(result.ok ? "/app" : here);
  }

  return (
    <main>
      <h1>Join {organization.name}</h1>
      <p>
        You&apos;ve been invited to join <strong>{organization.name}</strong> on KonFeaturely as {/^[aeiou]/.test(invitation.role) ? "an" : "a"}{" "}
        <strong>{invitation.role}</strong>.
      </p>
      {!user && (
        <p>
          <Link href={`/sign-in?next=${encodeURIComponent(here)}`}>Sign in with {invitation.email}</Link> to accept.
        </p>
      )}
      {user && !rightUser && (
        <>
          <p role="alert">
            This invitation is for {invitation.email}, but you&apos;re signed in as {user.email}. Sign out, then sign in with the invited address.
          </p>
          <form action={signOut}>
            <button type="submit" style={{ padding: "8px 12px" }}>
              Sign out
            </button>
          </form>
        </>
      )}
      {user && rightUser && (
        <form action={accept}>
          <button type="submit" style={{ padding: "8px 12px" }}>
            Accept invitation
          </button>
        </form>
      )}
    </main>
  );
}
