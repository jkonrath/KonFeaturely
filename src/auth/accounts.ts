import { and, eq } from "drizzle-orm";
import type { Actor } from "@/api/env";
import { defaultSlug, invitationStatus } from "@/api/format";
import { newId, sha256Hex } from "@/api/ids";
import { isUniqueViolation } from "@/api/resolve";
import { demoProjectRows } from "@/api/seed";
import { getDb } from "@/db/client";
import { apiKeys, environments, events, flagConfigs, flags, invitations, members, organizations, projects, segments, users } from "@/db/schema";
import { newEvent } from "@/webhooks/events";

// What a signed-in person can do before they have a dashboard: claim a
// sandbox, start a new organization, or accept an invitation. No HTTP here;
// the pages under app/ call these from server actions.

export type User = Pick<typeof users.$inferSelect, "id" | "email" | "name">;

export type Failure = { ok: false; code: string; message: string };
const fail = (code: string, message: string): Failure => ({ ok: false, code, message });

const actorOf = (user: User): Actor => ({ type: "user", id: user.id, name: user.name || user.email });

/** The organizations a user belongs to, oldest membership first. */
export async function listMemberships(userId: string) {
  return getDb()
    .select({ member: members, organization: organizations })
    .from(members)
    .innerJoin(organizations, eq(organizations.id, members.sandboxId))
    .where(eq(members.userId, userId))
    .orderBy(members.createdAt);
}

/**
 * Claims a sandbox for a user, who becomes its owner. The proof of ownership is
 * one of the sandbox's admin server keys. The sandbox stops expiring, and its
 * keys, projects, and flags stay as they are.
 */
export async function claimSandbox(user: User, serverKey: string, name?: string) {
  const db = getDb();
  const [row] = await db
    .select({ key: apiKeys, org: organizations })
    .from(apiKeys)
    .innerJoin(organizations, eq(organizations.id, apiKeys.sandboxId))
    .where(eq(apiKeys.secretHash, await sha256Hex(serverKey.trim())))
    .limit(1);
  if (!row || row.key.revokedAt) return fail("invalid_key", "That key isn't valid. Paste the whole server key, starting with kf_sk_.");
  if (row.key.type !== "server" || (row.key.role ?? "admin") !== "admin") {
    return fail("not_admin_key", "Use an admin server key (it starts with kf_sk_). Client keys and limited keys can't claim a sandbox.");
  }
  if (row.org.claimedAt) return fail("already_claimed", "This sandbox has already been claimed.");
  if (row.org.expiresAt.getTime() <= Date.now()) return fail("expired", "This sandbox has expired. Create a new organization instead.");

  const now = new Date();
  const newName = name?.trim() || row.org.name;
  const by = { sandboxId: row.org.id, actor: actorOf(user) };
  await db.batch([
    db.update(organizations).set({ claimedAt: now, name: newName, updatedAt: now }).where(eq(organizations.id, row.org.id)),
    db.insert(members).values({ id: newId("mem"), sandboxId: row.org.id, userId: user.id, role: "owner", createdAt: now, updatedAt: now }),
    db.insert(events).values(newEvent(by, { projectId: null, type: "organization.claimed", diff: { before: { claimed: false }, after: { claimed: true, owner: user.email } } })),
  ]);
  return { ok: true as const, organizationId: row.org.id };
}

function slugify(name: string) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return base.length >= 3 ? base : "";
}

/** Creates an organization owned by the user, with the same demo project a sandbox gets. */
export async function createOrganization(user: User, name: string) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 100) return fail("invalid_name", "Give the organization a name of 1 to 100 characters.");
  const db = getDb();
  const now = new Date();
  const id = newId("org");
  const demo = demoProjectRows(id, now);
  const by = { sandboxId: id, actor: actorOf(user) };
  // Try the readable slug first, then fall back to one that's always unique.
  for (const slug of [slugify(trimmed), defaultSlug(id).replace("sandbox-", "org-")].filter(Boolean)) {
    try {
      await db.batch([
        // expires_at is required by the column but ignored once claimed_at is set.
        db.insert(organizations).values({ id, slug, name: trimmed, claimedAt: now, createdAt: now, updatedAt: now, expiresAt: now }),
        db.insert(members).values({ id: newId("mem"), sandboxId: id, userId: user.id, role: "owner", createdAt: now, updatedAt: now }),
        db.insert(projects).values(demo.project),
        db.insert(environments).values(demo.environments),
        db.insert(segments).values(demo.segments),
        db.insert(flags).values(demo.flags),
        db.insert(flagConfigs).values(demo.configs),
        db.insert(events).values(newEvent(by, { projectId: null, type: "member.added", diff: { before: null, after: { email: user.email, role: "owner" } } })),
      ]);
      return { ok: true as const, organizationId: id };
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
  return fail("slug_taken", "Couldn't create the organization. Try a different name.");
}

/** Looks up an invitation by the token from its link. */
export async function findInvitation(token: string) {
  const [row] = await getDb()
    .select({ invitation: invitations, organization: organizations })
    .from(invitations)
    .innerJoin(organizations, eq(organizations.id, invitations.sandboxId))
    .where(eq(invitations.tokenHash, await sha256Hex(token)))
    .limit(1);
  return row ? { ...row, status: invitationStatus(row.invitation) } : null;
}

/** Accepts an invitation. The user must be signed in with the invited email address. */
export async function acceptInvitation(user: User, token: string) {
  const found = await findInvitation(token);
  if (!found) return fail("not_found", "This invitation link isn't valid.");
  const { invitation, organization, status } = found;
  if (status !== "pending") {
    return fail(`invitation_${status}`, status === "accepted" ? "This invitation was already accepted." : status === "revoked" ? "This invitation was revoked. Ask for a new one." : "This invitation has expired. Ask for a new one.");
  }
  if (invitation.email !== user.email.toLowerCase()) {
    return fail("wrong_email", `This invitation is for ${invitation.email}. Sign in with that address to accept it.`);
  }
  const db = getDb();
  const now = new Date();
  const [existing] = await db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.sandboxId, organization.id), eq(members.userId, user.id)));
  const accept = db.update(invitations).set({ acceptedAt: now }).where(eq(invitations.id, invitation.id));
  if (existing) {
    await accept;
    return { ok: true as const, organizationId: organization.id };
  }
  const by = { sandboxId: organization.id, actor: actorOf(user) };
  await db.batch([
    accept,
    db.insert(members).values({ id: newId("mem"), sandboxId: organization.id, userId: user.id, role: invitation.role, createdAt: now, updatedAt: now }),
    db.insert(events).values(newEvent(by, { projectId: null, type: "member.added", diff: { before: null, after: { email: user.email, role: invitation.role, invitation_id: invitation.id } } })),
  ]);
  return { ok: true as const, organizationId: organization.id };
}
