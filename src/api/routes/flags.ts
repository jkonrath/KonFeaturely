import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { environments, events, flagConfigs, flags, type Variation } from "@/db/schema";
import { diffOf, newEvent, publish } from "@/webhooks/events";
import { authorize } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { checkVariations, initialConfig, variationsUsedBy } from "../flag-rules";
import { formatFlag } from "../format";
import { newId } from "../ids";
import { paginate, paginationQuery } from "../pagination";
import { findFlag, findProject, isUniqueViolation } from "../resolve";
import { Name, ok, ResourceKey, Tags, Variation as VariationSchema } from "../schemas";
import { matchesQ } from "./projects";

const ProjectParam = z.object({ project: z.string() });
const FlagParams = z.object({ project: z.string(), flag: z.string() });

const listFlags = createRoute({
  method: "get",
  path: "/v1/projects/{project}/flags",
  request: {
    params: ProjectParam,
    query: z.object({
      ...paginationQuery,
      tag: z.string().optional(),
      archived: z.enum(["true", "false"]).default("false"),
      q: z.string().optional(),
      updated_after: z.iso.datetime({ offset: true }).optional(),
    }),
  },
  responses: { 200: ok("A page of flags.") },
});

const createFlag = createRoute({
  method: "post",
  path: "/v1/projects/{project}/flags",
  request: {
    params: ProjectParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            key: ResourceKey,
            name: Name,
            description: z.string().max(1000).optional(),
            type: z.enum(["boolean", "string", "number", "json"]),
            variations: z.array(VariationSchema).min(2).max(20).optional(),
            tags: Tags.optional(),
          }),
        },
      },
    },
  },
  responses: { 201: ok("The flag was created.") },
});

const getFlag = createRoute({
  method: "get",
  path: "/v1/projects/{project}/flags/{flag}",
  request: { params: FlagParams },
  responses: { 200: ok("The flag.") },
});

const updateFlag = createRoute({
  method: "patch",
  path: "/v1/projects/{project}/flags/{flag}",
  request: {
    params: FlagParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            name: Name.optional(),
            description: z.string().max(1000).nullable().optional(),
            variations: z.array(VariationSchema).min(2).max(20).optional(),
            tags: Tags.optional(),
          }),
        },
      },
    },
  },
  responses: { 200: ok("The updated flag.") },
});

const archiveFlag = createRoute({
  method: "post",
  path: "/v1/projects/{project}/flags/{flag}/archive",
  request: { params: FlagParams },
  responses: { 200: ok("The archived flag.") },
});

const unarchiveFlag = createRoute({
  method: "post",
  path: "/v1/projects/{project}/flags/{flag}/unarchive",
  request: { params: FlagParams },
  responses: { 200: ok("The restored flag.") },
});

export function registerFlags(app: OpenAPIHono<AppEnv>) {
  app.openapi(listFlags, async (c) => {
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const query = c.req.valid("query");
    const page = paginate(flags, "newest", query, (f: typeof flags.$inferSelect) => ({ t: f.createdAt.getTime(), id: f.id }));
    const rows = await getDb()
      .select()
      .from(flags)
      .where(
        and(
          eq(flags.projectId, project.id),
          query.archived === "true" ? isNotNull(flags.archivedAt) : isNull(flags.archivedAt),
          query.tag ? sql`exists (select 1 from json_each(${flags.tags}) where json_each.value = ${query.tag})` : undefined,
          query.q ? matchesQ(flags.key, flags.name, query.q) : undefined,
          query.updated_after ? gt(flags.updatedAt, new Date(query.updated_after)) : undefined,
          page.where,
        ),
      )
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatFlag), 200);
  });

  app.openapi(createFlag, async (c) => {
    authorize(c, "flags.write");
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const body = c.req.valid("json");
    const variations = checkVariations(body.type, body.variations as Variation[] | undefined);
    const now = new Date();
    const flag = {
      id: newId("flag"),
      projectId: project.id,
      key: body.key,
      name: body.name,
      description: body.description ?? null,
      type: body.type,
      variations,
      tags: body.tags ?? [],
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const db = getDb();
    const envs = await db.select({ id: environments.id }).from(environments).where(eq(environments.projectId, project.id));
    const configs = envs.map((e) => initialConfig(flag.id, e.id, variations, now));
    const event = newEvent(c.var.auth, {
      projectId: project.id,
      type: "flag.created",
      flagId: flag.id,
      diff: { before: null, after: formatFlag(flag) },
    });
    try {
      await db.batch([
        db.insert(flags).values(flag),
        ...(configs.length ? [db.insert(flagConfigs).values(configs)] : []),
        db.insert(events).values(event),
      ]);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError("conflict_error", "key_already_exists", `A flag with key "${body.key}" already exists in this project.`, "key");
      }
      throw err;
    }
    await publish(event);
    return c.json(formatFlag(flag), 201);
  });

  app.openapi(getFlag, async (c) => {
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    return c.json(formatFlag(await findFlag(project.id, params.flag)), 200);
  });

  app.openapi(updateFlag, async (c) => {
    authorize(c, "flags.write");
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    const flag = await findFlag(project.id, params.flag);
    const body = c.req.valid("json");
    const db = getDb();

    let variations = flag.variations;
    if (body.variations) {
      variations = checkVariations(flag.type, body.variations as Variation[]);
      const kept = new Set(variations.map((v) => v.key));
      const configs = await db
        .select({ config: flagConfigs, envKey: environments.key })
        .from(flagConfigs)
        .innerJoin(environments, eq(environments.id, flagConfigs.environmentId))
        .where(eq(flagConfigs.flagId, flag.id));
      for (const { config, envKey } of configs) {
        const missing = [...variationsUsedBy(config)].find((key) => !kept.has(key));
        if (missing) {
          throw new ApiError("conflict_error", "variation_in_use", `Variation "${missing}" is still used by the flag config in ${envKey}.`, "variations");
        }
      }
    }

    const updated = {
      ...flag,
      name: body.name ?? flag.name,
      description: body.description === undefined ? flag.description : body.description,
      tags: body.tags ?? flag.tags,
      variations,
      updatedAt: new Date(),
    };
    const diff = diffOf(formatFlag(flag), formatFlag(updated));
    if (!diff) return c.json(formatFlag(flag), 200);
    const event = newEvent(c.var.auth, { projectId: project.id, type: "flag.updated", flagId: flag.id, diff });
    await db.batch([
      db
        .update(flags)
        .set({ name: updated.name, description: updated.description, tags: updated.tags, variations, updatedAt: updated.updatedAt })
        .where(eq(flags.id, flag.id)),
      db.insert(events).values(event),
    ]);
    await publish(event);
    return c.json(formatFlag(updated), 200);
  });

  const setArchived = (archive: boolean) => async (c: Parameters<Parameters<typeof app.openapi<typeof archiveFlag>>[1]>[0]) => {
    authorize(c, "flags.write");
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    const flag = await findFlag(project.id, params.flag);
    if ((flag.archivedAt !== null) === archive) return c.json(formatFlag(flag), 200);
    const now = new Date();
    const updated = { ...flag, archivedAt: archive ? now : null, updatedAt: now };
    // Unarchiving is a flag.updated event; the spec has no flag.unarchived.
    const event = newEvent(c.var.auth, {
      projectId: project.id,
      type: archive ? "flag.archived" : "flag.updated",
      flagId: flag.id,
      diff: diffOf(formatFlag(flag), formatFlag(updated))!,
    });
    const db = getDb();
    await db.batch([
      db.update(flags).set({ archivedAt: updated.archivedAt, updatedAt: now }).where(eq(flags.id, flag.id)),
      db.insert(events).values(event),
    ]);
    await publish(event);
    return c.json(formatFlag(updated), 200);
  };

  app.openapi(archiveFlag, setArchived(true));
  app.openapi(unarchiveFlag, setArchived(false));
}
