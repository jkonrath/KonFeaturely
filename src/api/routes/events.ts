import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, gt, ne } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events } from "@/db/schema";
import type { AppEnv } from "../env";
import { formatEvent } from "../format";
import { paginate, paginationQuery } from "../pagination";
import { findFlag, findProject } from "../resolve";
import { ok } from "../schemas";

const listEvents = createRoute({
  method: "get",
  path: "/v1/projects/{project}/events",
  request: {
    params: z.object({ project: z.string() }),
    query: z.object({
      ...paginationQuery,
      type: z.enum(["flag.created", "flag.updated", "flag.archived", "flag.config.updated", "webhook.test"]).optional(),
      flag: z.string().optional(),
      created_after: z.iso.datetime({ offset: true }).optional(),
    }),
  },
  responses: { 200: ok("A page of events.") },
});

export function registerEvents(app: OpenAPIHono<AppEnv>) {
  app.openapi(listEvents, async (c) => {
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const query = c.req.valid("query");
    const flag = query.flag ? await findFlag(project.id, query.flag) : null;
    const page = paginate(events, "newest", query, (e: typeof events.$inferSelect) => ({ t: e.createdAt.getTime(), id: e.id }));
    const rows = await getDb()
      .select()
      .from(events)
      .where(
        and(
          eq(events.projectId, project.id),
          ne(events.type, "webhook.test"),
          query.type ? eq(events.type, query.type) : undefined,
          flag ? eq(events.flagId, flag.id) : undefined,
          query.created_after ? gt(events.createdAt, new Date(query.created_after)) : undefined,
          page.where,
        ),
      )
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatEvent), 200);
  });
}
