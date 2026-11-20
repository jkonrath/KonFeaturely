import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { listMemberships } from "@/auth/accounts";
import { requireUser } from "@/auth/session";
import { ClaimForm, CreateForm } from "./forms";

export const metadata: Metadata = { title: "Welcome · KonFeaturely" };
export const dynamic = "force-dynamic";

// Where people land after signing in. Anyone who already belongs to an
// organization goes straight to the dashboard, unless they asked to add one.
export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const user = await requireUser("/welcome");
  const memberships = await listMemberships(user.id);
  if (memberships.length && (await searchParams).new === undefined) redirect("/app");
  return (
    <main>
      <h1>Welcome to KonFeaturely</h1>
      <p>You&apos;re signed in as {user.email}. Set up an organization to start using the dashboard.</p>

      <h2>Claim a sandbox</h2>
      <p>
        Already tried the API? Paste the server key you got from <code>POST /v1/sandbox</code>. The sandbox becomes your organization, it stops
        expiring, and its keys, projects, and flags stay as they are.
      </p>
      <ClaimForm />

      <h2>Or start fresh</h2>
      <p>Create a new organization with a demo project to explore.</p>
      <CreateForm />
    </main>
  );
}
