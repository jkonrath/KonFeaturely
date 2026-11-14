import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, count, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { environments, events, flagConfigs, flags } from "@/db/schema";
import { newEvent } from "@/webhooks/events";
import { authorize } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { initialConfig } from "../flag-rules";
import { formatEnvironment } from "../format";
import { newId } from "../ids";
import { paginate, paginationQuery } from "../pagination";
import { findEnvironment, findProject, isUniqueViolation } from "../resolve";
import { Name, ok, ResourceKey } from "../schemas";

const ProjectParam = z.object({ project: z.string() });
const EnvironmentParams = z.object({ project: z.string(), environment: z.string() });

const listEnvironments = createRoute({
  method: "get",
  path: "/v1/projects/{project}/environments",
  request: { params: ProjectParam, query: z.object(paginationQuery) },
  responses: { 200: ok("A page of environments.") },
});

const createEnvironment = createRoute({
  method: "post",
  path: "/v1/projects/{project}/environments",
  request: {
    params: ProjectParam,
    body: { required: true, content: { "application/json": { schema: z.strictObject({ key: ResourceKey, name: Name }) } } },
  },
  responses: { 201: ok("The environment was created.") },
});

const getEnvironment = createRoute({
  method: "get",
  path: "/v1/projects/{project}/environments/{environment}",
  request: { params: EnvironmentParams },
  responses: { 200: ok("The environment.") },
});

const updateEnvironment = createRoute({
  method: "patch",
  path: "/v1/projects/{project}/environments/{environment}",
  request: {
    params: EnvironmentParams,
    body: { required: true, content: { "application/json": { schema: z.strictObject({ name: Name.optional() }) } } },
  },
  responses: { 200: ok("The updated environment.") },
});

const deleteEnvironment = createRoute({
  method: "delete",
  path: "/v1/projects/{project}/environments/{environment}",
  request: { params: EnvironmentParams },
  responses: { 204: { description: "The environment was deleted." } },
});

const setProtection = createRoute({
  method: "put",
  path: "/v1/projects/{project}/environments/{environment}/protection",
  request: {
    params: EnvironmentParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({ enabled: z.boolean(), allowed_roles: z.array(z.enum(["admin", "editor"])) }),
        },
      },
    },
  },
  responses: { 200: ok("The environment with its new protection.") },
});

export function registerEnvironments(app: OpenAPIHono<AppEnv>) {
  app.openapi(listEnvironments, async (c) => {
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const page = paginate(environments, "oldest", c.req.valid("query"), (e: typeof environments.$inferSelect) => ({ t: e.createdAt.getTime(), id: e.id }));
    const rows = await getDb()
      .select()
      .from(environments)
      .where(and(eq(environments.projectId, project.id), page.where))
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatEnvironment), 200);
  });

  app.openapi(createEnvironment, async (c) => {
    authorize(c, "environments.manage");
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const body = c.req.valid("json");
    const now = new Date();
    const env = { id: newId("env"), projectId: project.id, key: body.key, name: body.name, protected: false, allowedRoles: [], createdAt: now, updatedAt: now };
    const db = getDb();
    const projectFlags = await db.select().from(flags).where(eq(flags.projectId, project.id));
    const configs = projectFlags.map((f) => initialConfig(f.id, env.id, f.variations, now));
    try {
      await db.batch([db.insert(environments).values(env), ...(configs.length ? [db.insert(flagConfigs).values(configs)] : [])]);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError("conflict_error", "key_already_exists", `An environment with key "${body.key}" already exists in this project.`, "key");
      }
      throw err;
    }
    return c.json(formatEnvironment(env), 201);
  });

  app.openapi(getEnvironment, async (c) => {
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    return c.json(formatEnvironment(await findEnvironment(project.id, params.environment)), 200);
  });

  app.openapi(updateEnvironment, async (c) => {
    authorize(c, "environments.manage");
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    const env = await findEnvironment(project.id, params.environment);
    const body = c.req.valid("json");
    if (body.name === undefined) return c.json(formatEnvironment(env), 200);
    const updated = { ...env, name: body.name, updatedAt: new Date() };
    await getDb().update(environments).set({ name: updated.name, updatedAt: updated.updatedAt }).where(eq(environments.id, env.id));
    return c.json(formatEnvironment(updated), 200);
  });

  app.openapi(setProtection, async (c) => {
    authorize(c, "environments.protect");
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    const env = await findEnvironment(project.id, params.environment);
    const body = c.req.valid("json");
    const allowedRoles = body.enabled ? [...new Set(body.allowed_roles)] : [];
    const updated = { ...env, protected: body.enabled, allowedRoles, updatedAt: new Date() };
    const before = formatEnvironment(env).protection;
    const after = formatEnvironment(updated).protection;
    if (JSON.stringify(before) === JSON.stringify(after)) return c.json(formatEnvironment(env), 200);
    const event = newEvent(c.var.auth, {
      projectId: project.id,
      type: "environment.protection.updated",
      environmentId: env.id,
      diff: { before: { protection: before }, after: { protection: after } },
    });
    const db = getDb();
    await db.batch([
      db.update(environments).set({ protected: updated.protected, allowedRoles, updatedAt: updated.updatedAt }).where(eq(environments.id, env.id)),
      db.insert(events).values(event),
    ]);
    return c.json(formatEnvironment(updated), 200);
  });

  app.openapi(deleteEnvironment, async (c) => {
    authorize(c, "environments.manage");
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    const env = await findEnvironment(project.id, params.environment);
    const db = getDb();
    const [{ n }] = await db.select({ n: count() }).from(environments).where(eq(environments.projectId, project.id));
    if (n <= 1) throw new ApiError("conflict_error", "last_environment", "A project needs at least one environment.");
    await db.batch([
      db.delete(flagConfigs).where(eq(flagConfigs.environmentId, env.id)),
      db.delete(environments).where(eq(environments.id, env.id)),
    ]);
    return c.body(null, 204);
  });
}
