import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { environments, events, flagConfigs, flags, projects, segments, webhookDeliveries, webhooks } from "@/db/schema";
import { authorize } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { formatProject } from "../format";
import { newId } from "../ids";
import { paginate, paginationQuery } from "../pagination";
import { findProject, isUniqueViolation } from "../resolve";
import { Name, ok, ResourceKey } from "../schemas";
import { environmentRows } from "../seed";

export const ProjectParam = z.object({ project: z.string() });

const listProjects = createRoute({
  method: "get",
  path: "/v1/projects",
  request: {
    query: z.object({ ...paginationQuery, q: z.string().optional(), updated_after: z.iso.datetime({ offset: true }).optional() }),
  },
  responses: { 200: ok("A page of projects.") },
});

const createProject = createRoute({
  method: "post",
  path: "/v1/projects",
  request: {
    body: { required: true, content: { "application/json": { schema: z.strictObject({ key: ResourceKey, name: Name }) } } },
  },
  responses: { 201: ok("The project was created.") },
});

const getProject = createRoute({
  method: "get",
  path: "/v1/projects/{project}",
  request: { params: ProjectParam },
  responses: { 200: ok("The project.") },
});

const updateProject = createRoute({
  method: "patch",
  path: "/v1/projects/{project}",
  request: {
    params: ProjectParam,
    body: { required: true, content: { "application/json": { schema: z.strictObject({ name: Name.optional() }) } } },
  },
  responses: { 200: ok("The updated project.") },
});

const deleteProject = createRoute({
  method: "delete",
  path: "/v1/projects/{project}",
  request: { params: ProjectParam },
  responses: { 204: { description: "The project was deleted." } },
});

/** Case-insensitive "key or name contains q". */
export function matchesQ(keyCol: unknown, nameCol: unknown, q: string) {
  return sql`(instr(lower(${keyCol}), lower(${q})) > 0 or instr(lower(${nameCol}), lower(${q})) > 0)`;
}

export function registerProjects(app: OpenAPIHono<AppEnv>) {
  app.openapi(listProjects, async (c) => {
    const query = c.req.valid("query");
    const page = paginate(projects, "newest", query, (p: typeof projects.$inferSelect) => ({ t: p.createdAt.getTime(), id: p.id }));
    const rows = await getDb()
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.sandboxId, c.var.auth.sandboxId),
          query.q ? matchesQ(projects.key, projects.name, query.q) : undefined,
          query.updated_after ? gt(projects.updatedAt, new Date(query.updated_after)) : undefined,
          page.where,
        ),
      )
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatProject), 200);
  });

  app.openapi(createProject, async (c) => {
    authorize(c, "projects.manage");
    const body = c.req.valid("json");
    const now = new Date();
    const project = { id: newId("proj"), sandboxId: c.var.auth.sandboxId, key: body.key, name: body.name, createdAt: now, updatedAt: now };
    const db = getDb();
    try {
      await db.batch([db.insert(projects).values(project), db.insert(environments).values(environmentRows(project.id, now))]);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError("conflict_error", "key_already_exists", `A project with key "${body.key}" already exists.`, "key");
      }
      throw err;
    }
    return c.json(formatProject(project), 201);
  });

  app.openapi(getProject, async (c) => {
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    return c.json(formatProject(project), 200);
  });

  app.openapi(updateProject, async (c) => {
    authorize(c, "projects.manage");
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const body = c.req.valid("json");
    if (body.name === undefined) return c.json(formatProject(project), 200);
    const updated = { ...project, name: body.name, updatedAt: new Date() };
    await getDb().update(projects).set({ name: updated.name, updatedAt: updated.updatedAt }).where(eq(projects.id, project.id));
    return c.json(formatProject(updated), 200);
  });

  app.openapi(deleteProject, async (c) => {
    authorize(c, "projects.manage");
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const db = getDb();
    const flagIds = db.select({ id: flags.id }).from(flags).where(eq(flags.projectId, project.id));
    await db.batch([
      db.delete(flagConfigs).where(inArray(flagConfigs.flagId, flagIds)),
      db.delete(webhookDeliveries).where(inArray(webhookDeliveries.webhookId, db.select({ id: webhooks.id }).from(webhooks).where(eq(webhooks.projectId, project.id)))),
      db.delete(webhooks).where(eq(webhooks.projectId, project.id)),
      db.delete(events).where(eq(events.projectId, project.id)),
      db.delete(flags).where(eq(flags.projectId, project.id)),
      db.delete(segments).where(eq(segments.projectId, project.id)),
      db.delete(environments).where(eq(environments.projectId, project.id)),
      db.delete(projects).where(eq(projects.id, project.id)),
    ]);
    return c.body(null, 204);
  });
}
