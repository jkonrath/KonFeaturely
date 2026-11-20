import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { cache } from "react";
import type { Auth } from "@/api/env";
import { can, type Action } from "@/auth/permissions";
import { requireUser } from "@/auth/session";
import { getDb } from "@/db/client";
import { members, organizations } from "@/db/schema";

/** The API auth for a member acting in the dashboard. */
export function memberAuth(user: { id: string; email: string; name: string | null }, member: typeof members.$inferSelect): Auth {
  return {
    sandboxId: member.sandboxId,
    keyId: member.id,
    keyType: "server",
    role: member.role,
    actor: { type: "user", id: user.id, name: user.name || user.email },
  };
}

/**
 * The signed-in member of an organization, for dashboard pages and actions.
 * Sends signed-out visitors to sign-in and returns a 404 to anyone who isn't a
 * member, so organization IDs in URLs can't be probed. Server actions must call
 * this themselves: a layout's check doesn't cover them.
 */
export const requireMember = cache(async (orgId: string, next = `/app/${orgId}`) => {
  const user = await requireUser(next);
  const [row] = await getDb()
    .select({ member: members, organization: organizations })
    .from(members)
    .innerJoin(organizations, eq(organizations.id, members.sandboxId))
    .where(and(eq(members.userId, user.id), eq(members.sandboxId, orgId)))
    .limit(1);
  if (!row) notFound();
  const auth = memberAuth(user, row.member);
  return {
    user,
    member: row.member,
    organization: row.organization,
    auth,
    /** Whether the member's role allows an action, to hide controls they can't use. The API still checks. */
    can: (action: Action) => can(row.member.role, action),
  };
});

export type MemberContext = Awaited<ReturnType<typeof requireMember>>;
