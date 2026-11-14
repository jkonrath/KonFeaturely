import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events, organizations } from "@/db/schema";
import { diffOf, newEvent } from "@/webhooks/events";
import { authorize } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { formatOrganization } from "../format";
import { isUniqueViolation } from "../resolve";
import { Name, ok, Slug } from "../schemas";

const getOrganization = createRoute({
  method: "get",
  path: "/v1/organization",
  responses: { 200: ok("The current organization.") },
});

const updateOrganization = createRoute({
  method: "patch",
  path: "/v1/organization",
  request: {
    body: { required: true, content: { "application/json": { schema: z.strictObject({ name: Name.optional(), slug: Slug.optional() }) } } },
  },
  responses: { 200: ok("The updated organization.") },
});

export async function loadOrganization(id: string) {
  const [org] = await getDb().select().from(organizations).where(eq(organizations.id, id));
  return org;
}

export function registerOrganization(app: OpenAPIHono<AppEnv>) {
  app.openapi(getOrganization, async (c) => c.json(formatOrganization(await loadOrganization(c.var.auth.sandboxId)), 200));

  app.openapi(updateOrganization, async (c) => {
    authorize(c, "organization.update");
    const org = await loadOrganization(c.var.auth.sandboxId);
    const body = c.req.valid("json");
    const updated = { ...org, name: body.name ?? org.name, slug: body.slug ?? formatOrganization(org).slug, updatedAt: new Date() };
    const diff = diffOf(formatOrganization(org), formatOrganization(updated));
    if (!diff) return c.json(formatOrganization(org), 200);
    const event = newEvent(c.var.auth, { projectId: null, type: "organization.updated", diff });
    const db = getDb();
    try {
      await db.batch([
        db.update(organizations).set({ name: updated.name, slug: updated.slug, updatedAt: updated.updatedAt }).where(eq(organizations.id, org.id)),
        db.insert(events).values(event),
      ]);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiError("conflict_error", "slug_already_exists", `The slug "${updated.slug}" is taken. Choose another one.`, "slug");
      throw err;
    }
    return c.json(formatOrganization(updated), 200);
  });
}
