import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events, invitations, members, users } from "@/db/schema";
import { sendInvitationEmail } from "@/email/invitations";
import { runInBackground } from "../background";
import { newEvent } from "@/webhooks/events";
import { authorize } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { formatInvitation, invitationStatus } from "../format";
import { newId, randomString, sha256Hex } from "../ids";
import { paginate, paginationQuery } from "../pagination";
import { KeyRole, ok } from "../schemas";
import { loadOrganization } from "./organization";

export const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

const listInvitations = createRoute({
  method: "get",
  path: "/v1/invitations",
  request: { query: z.object({ ...paginationQuery, status: z.enum(["pending", "accepted", "revoked", "expired"]).optional() }) },
  responses: { 200: ok("A page of invitations.") },
});

const createInvitation = createRoute({
  method: "post",
  path: "/v1/invitations",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: z.strictObject({ email: z.email().max(254), role: KeyRole }) } },
    },
  },
  responses: { 201: ok("The invitation was created and emailed.") },
});

const revokeInvitation = createRoute({
  method: "delete",
  path: "/v1/invitations/{invitation}",
  request: { params: z.object({ invitation: z.string() }) },
  responses: { 200: ok("The invitation was revoked.") },
});

/** SQL for an invitation status, matching invitationStatus() in format.ts. */
function statusIs(status: ReturnType<typeof invitationStatus>, now: Date) {
  switch (status) {
    case "accepted":
      return isNotNull(invitations.acceptedAt);
    case "revoked":
      return and(isNull(invitations.acceptedAt), isNotNull(invitations.revokedAt));
    case "pending":
      return and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, now));
    case "expired":
      return and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), lte(invitations.expiresAt, now));
  }
}

export function registerInvitations(app: OpenAPIHono<AppEnv>) {
  app.openapi(listInvitations, async (c) => {
    authorize(c, "invitations.manage");
    const query = c.req.valid("query");
    const page = paginate(invitations, "newest", query, (i: typeof invitations.$inferSelect) => ({ t: i.createdAt.getTime(), id: i.id }));
    const rows = await getDb()
      .select()
      .from(invitations)
      .where(and(eq(invitations.sandboxId, c.var.auth.sandboxId), query.status ? statusIs(query.status, new Date()) : undefined, page.where))
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatInvitation), 200);
  });

  app.openapi(createInvitation, async (c) => {
    const auth = authorize(c, "invitations.manage");
    const org = await loadOrganization(auth.sandboxId);
    if (!org.claimedAt) {
      throw new ApiError("conflict_error", "organization_not_claimed", "Claim this sandbox in the dashboard before you invite anyone.");
    }
    const body = c.req.valid("json");
    const email = body.email.toLowerCase();
    const db = getDb();

    const [member] = await db
      .select({ id: members.id })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.sandboxId, org.id), eq(users.email, email)))
      .limit(1);
    if (member) throw new ApiError("conflict_error", "already_a_member", `${email} is already a member of this organization.`, "email");

    const now = new Date();
    const [pending] = await db
      .select({ id: invitations.id })
      .from(invitations)
      .where(and(eq(invitations.sandboxId, org.id), eq(invitations.email, email), statusIs("pending", now)))
      .limit(1);
    if (pending) {
      throw new ApiError("conflict_error", "invitation_already_pending", `${email} already has a pending invitation. Revoke it to send a new one.`, "email");
    }

    const token = randomString(32);
    const row = {
      id: newId("inv"),
      sandboxId: org.id,
      email,
      role: body.role,
      tokenHash: await sha256Hex(token),
      inviterType: auth.actor.type,
      inviterId: auth.actor.id,
      inviterName: auth.actor.name,
      createdAt: now,
      expiresAt: new Date(now.getTime() + INVITATION_LIFETIME_MS),
      acceptedAt: null,
      revokedAt: null,
    };
    const event = newEvent(auth, { projectId: null, type: "invitation.created", diff: { before: null, after: { id: row.id, email, role: row.role } } });
    await db.batch([db.insert(invitations).values(row), db.insert(events).values(event)]);
    runInBackground(() => sendInvitationEmail({ to: email, organizationName: org.name, role: row.role, token, expiresAt: row.expiresAt }));
    return c.json(formatInvitation(row), 201);
  });

  app.openapi(revokeInvitation, async (c) => {
    authorize(c, "invitations.manage");
    const { invitation: id } = c.req.valid("param");
    const db = getDb();
    const [inv] = await db
      .select()
      .from(invitations)
      .where(and(eq(invitations.sandboxId, c.var.auth.sandboxId), eq(invitations.id, id)));
    if (!inv) throw new ApiError("not_found_error", "resource_not_found", `No invitation with ID "${id}".`, "invitation");
    const status = invitationStatus(inv);
    if (status !== "pending") throw new ApiError("conflict_error", "invitation_not_pending", status === "expired" ? "This invitation has expired." : `This invitation was already ${status}.`);

    const revoked = { ...inv, revokedAt: new Date() };
    const event = newEvent(c.var.auth, {
      projectId: null,
      type: "invitation.revoked",
      diff: { before: { id: inv.id, email: inv.email, status: "pending" }, after: { id: inv.id, email: inv.email, status: "revoked" } },
    });
    await db.batch([db.update(invitations).set({ revokedAt: revoked.revokedAt }).where(eq(invitations.id, inv.id)), db.insert(events).values(event)]);
    return c.json(formatInvitation(revoked), 200);
  });
}
