import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { listMemberships } from "@/auth/accounts";
import { requireUser, signOut } from "@/auth/session";

export const metadata: Metadata = { title: "Dashboard · KonFeaturely" };
export const dynamic = "force-dynamic";

// A placeholder home for signed-in members. The real dashboard pages (flags,
// environments, keys, webhooks, members, audit log) replace this in the next step.
export default async function DashboardHome() {
  const user = await requireUser("/app");
  const memberships = await listMemberships(user.id);
  if (!memberships.length) redirect("/welcome");
  return (
    <main>
      <h1>Your organizations</h1>
      <p>Signed in as {user.email}.</p>
      <ul>
        {memberships.map(({ member, organization }) => (
          <li key={member.id}>
            <strong>{organization.name}</strong> (<code>{organization.id}</code>): you&apos;re {/^[aeiou]/.test(member.role) ? "an" : "a"} {member.role}
          </li>
        ))}
      </ul>
      <p>The dashboard is on its way. Until then, manage flags with the API.</p>
      <p>
        <Link href="/welcome?new">Add another organization</Link>
      </p>
      <form action={signOut}>
        <button type="submit" style={{ padding: "8px 12px" }}>
          Sign out
        </button>
      </form>
    </main>
  );
}
