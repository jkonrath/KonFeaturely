import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, count, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events, members, users } from "@/db/schema";
import { newEvent } from "@/webhooks/events";
import { authorize } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { formatMember } from "../format";
import { paginate, paginationQuery } from "../pagination";
import { ok } from "../schemas";

const Role = z.enum(["owner", "admin", "editor", "viewer"]);

const MemberParam = z.object({ member: z.string() });

const listMembers = createRoute({
  method: "get",
  path: "/v1/members",
  request: { query: z.object({ ...paginationQuery, role: Role.optional() }) },
  responses: { 200: ok("A page of members.") },
});

const getMember = createRoute({
  method: "get",
  path: "/v1/members/{member}",
  request: { params: MemberParam },
  responses: { 200: ok("The member.") },
});

const updateMember = createRoute({
  method: "patch",
  path: "/v1/members/{member}",
  request: {
    params: MemberParam,
    body: { required: true, content: { "application/json": { schema: z.strictObject({ role: Role }) } } },
  },
  responses: { 200: ok("The updated member.") },
});

const removeMember = createRoute({
  method: "delete",
  path: "/v1/members/{member}",
  request: { params: MemberParam },
  responses: { 204: { description: "The member was removed." } },
});

async function findMember(sandboxId: string, id: string) {
  const [row] = await getDb()
    .select({ member: members, user: users })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.sandboxId, sandboxId), eq(members.id, id)));
  if (!row) throw new ApiError("not_found_error", "resource_not_found", `No member with ID "${id}".`, "member");
  return row;
}

/** API keys can't change or remove owners; only an owner can, in the dashboard. */
function guardOwner(c: Parameters<typeof authorize>[0], member: typeof members.$inferSelect) {
  if (member.role === "owner") authorize(c, "owners.manage");
}

/** Throws a 409 if the member is the organization's only owner. */
async function guardLastOwner(member: typeof members.$inferSelect) {
  if (member.role !== "owner") return;
  const [{ owners }] = await getDb()
    .select({ owners: count() })
    .from(members)
    .where(and(eq(members.sandboxId, member.sandboxId), eq(members.role, "owner")));
  if (owners <= 1) {
    throw new ApiError("conflict_error", "last_owner", "An organization needs at least one owner. Make someone else an owner first.");
  }
}

export function registerMembers(app: OpenAPIHono<AppEnv>) {
  app.openapi(listMembers, async (c) => {
    const query = c.req.valid("query");
    const page = paginate(members, "oldest", query, (r: { member: typeof members.$inferSelect; user: typeof users.$inferSelect }) => ({ t: r.member.createdAt.getTime(), id: r.member.id }));
    const rows = await getDb()
      .select({ member: members, user: users })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.sandboxId, c.var.auth.sandboxId), query.role ? eq(members.role, query.role) : undefined, page.where))
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, (r) => formatMember(r.member, r.user)), 200);
  });

  app.openapi(getMember, async (c) => {
    const { member, user } = await findMember(c.var.auth.sandboxId, c.req.valid("param").member);
    return c.json(formatMember(member, user), 200);
  });

  app.openapi(updateMember, async (c) => {
    authorize(c, "members.manage");
    const { member, user } = await findMember(c.var.auth.sandboxId, c.req.valid("param").member);
    guardOwner(c, member);
    const { role } = c.req.valid("json");
    if (role === "owner") authorize(c, "owners.manage");
    if (role === member.role) return c.json(formatMember(member, user), 200);
    await guardLastOwner(member);
    const updated = { ...member, role, updatedAt: new Date() };
    const event = newEvent(c.var.auth, {
      projectId: null,
      type: "member.updated",
      diff: { before: { id: member.id, email: user.email, role: member.role }, after: { id: member.id, email: user.email, role } },
    });
    const db = getDb();
    await db.batch([
      db.update(members).set({ role, updatedAt: updated.updatedAt }).where(eq(members.id, member.id)),
      db.insert(events).values(event),
    ]);
    return c.json(formatMember(updated, user), 200);
  });

  app.openapi(removeMember, async (c) => {
    authorize(c, "members.manage");
    const { member, user } = await findMember(c.var.auth.sandboxId, c.req.valid("param").member);
    guardOwner(c, member);
    await guardLastOwner(member);
    const event = newEvent(c.var.auth, {
      projectId: null,
      type: "member.removed",
      diff: { before: { id: member.id, email: user.email, role: member.role }, after: null },
    });
    const db = getDb();
    await db.batch([db.delete(members).where(eq(members.id, member.id)), db.insert(events).values(event)]);
    return c.body(null, 204);
  });
}
