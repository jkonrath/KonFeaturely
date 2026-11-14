import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, gt, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { getDb } from "@/db/client";
import { EVENT_TYPES, events, projects } from "@/db/schema";
import type { AppEnv } from "../env";
import { formatEvent } from "../format";
import { paginate, paginationQuery } from "../pagination";
import { findProject } from "../resolve";
import { ok } from "../schemas";

const listAuditLog = createRoute({
  method: "get",
  path: "/v1/audit-log",
  request: {
    query: z.object({
      ...paginationQuery,
      type: z.enum(EVENT_TYPES).optional(),
      project: z.string().optional(),
      actor_type: z.enum(["user", "api_key"]).optional(),
      actor: z.string().optional(),
      created_after: z.iso.datetime({ offset: true }).optional(),
      created_before: z.iso.datetime({ offset: true }).optional(),
    }),
  },
  responses: { 200: ok("A page of events.") },
});

export function registerAuditLog(app: OpenAPIHono<AppEnv>) {
  app.openapi(listAuditLog, async (c) => {
    const { sandboxId } = c.var.auth;
    const query = c.req.valid("query");
    const project = query.project ? await findProject(sandboxId, query.project) : null;
    const db = getDb();
    // Events written before Phase 2 have no sandbox_id; find them through their project.
    const inOrg = or(
      eq(events.sandboxId, sandboxId),
      and(isNull(events.sandboxId), inArray(events.projectId, db.select({ id: projects.id }).from(projects).where(eq(projects.sandboxId, sandboxId)))),
    );
    const page = paginate(events, "newest", query, (e: typeof events.$inferSelect) => ({ t: e.createdAt.getTime(), id: e.id }));
    const rows = await db
      .select()
      .from(events)
      .where(
        and(
          inOrg,
          ne(events.type, "webhook.test"),
          query.type ? eq(events.type, query.type) : undefined,
          project ? eq(events.projectId, project.id) : undefined,
          query.actor_type ? eq(events.actorType, query.actor_type) : undefined,
          query.actor ? eq(events.actorId, query.actor) : undefined,
          query.created_after ? gt(events.createdAt, new Date(query.created_after)) : undefined,
          query.created_before ? lt(events.createdAt, new Date(query.created_before)) : undefined,
          page.where,
        ),
      )
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatEvent), 200);
  });
}
