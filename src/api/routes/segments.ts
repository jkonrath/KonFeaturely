import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "@/db/client";
import { environments, events, flagConfigs, flags, segments, type Condition } from "@/db/schema";
import { diffOf, newEvent } from "@/webhooks/events";
import { authorize, authorizeConfigChange } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { segmentsUsedBy } from "../flag-rules";
import { formatSegment } from "../format";
import { newId } from "../ids";
import { paginate, paginationQuery } from "../pagination";
import { findProject, findSegment, isUniqueViolation } from "../resolve";
import { ConditionOperator, Name, ok, ResourceKey } from "../schemas";
import { matchesQ } from "./projects";

// Segments: reusable groups of contexts that flag rules target with
// in_segment and not_in_segment. See .claude/docs/segments.md.

const ProjectParam = z.object({ project: z.string() });
const SegmentParams = z.object({ project: z.string(), segment: z.string() });

const Keys = z.array(z.string().min(1)).max(1000);
const SegmentCondition = z.strictObject({
  attribute: z.string().min(1),
  operator: ConditionOperator,
  values: z.array(z.union([z.string(), z.number(), z.boolean()])).min(1).max(100),
});
const Conditions = z.array(SegmentCondition).max(20);
const Match = z.enum(["all", "any"]);
const Description = z.string().max(500).nullable();

const listSegments = createRoute({
  method: "get",
  path: "/v1/projects/{project}/segments",
  request: {
    params: ProjectParam,
    query: z.object({
      ...paginationQuery,
      q: z.string().optional(),
      updated_after: z.iso.datetime({ offset: true }).optional(),
    }),
  },
  responses: { 200: ok("A page of segments.") },
});

const createSegment = createRoute({
  method: "post",
  path: "/v1/projects/{project}/segments",
  request: {
    params: ProjectParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            key: ResourceKey,
            name: Name,
            description: Description.optional(),
            included: Keys.optional(),
            excluded: Keys.optional(),
            match: Match.optional(),
            conditions: Conditions.optional(),
          }),
        },
      },
    },
  },
  responses: { 201: ok("The segment was created.") },
});

const getSegment = createRoute({
  method: "get",
  path: "/v1/projects/{project}/segments/{segment}",
  request: { params: SegmentParams },
  responses: { 200: ok("The segment.") },
});

const updateSegment = createRoute({
  method: "patch",
  path: "/v1/projects/{project}/segments/{segment}",
  request: {
    params: SegmentParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            name: Name.optional(),
            description: Description.optional(),
            included: Keys.optional(),
            excluded: Keys.optional(),
            match: Match.optional(),
            conditions: Conditions.optional(),
          }),
        },
      },
    },
  },
  responses: { 200: ok("The updated segment.") },
});

const deleteSegment = createRoute({
  method: "delete",
  path: "/v1/projects/{project}/segments/{segment}",
  request: { params: SegmentParams },
  responses: { 204: { description: "The segment was deleted." } },
});

/** Every flag config in the project whose rules name the segment, with its flag and environment. */
async function configsUsing(projectId: string, segmentKey: string) {
  const rows = await getDb()
    .select({ rules: flagConfigs.rules, flagKey: flags.key, env: environments })
    .from(flagConfigs)
    .innerJoin(flags, eq(flags.id, flagConfigs.flagId))
    .innerJoin(environments, eq(environments.id, flagConfigs.environmentId))
    .where(eq(flags.projectId, projectId));
  return rows.filter((r) => segmentsUsedBy(r).has(segmentKey));
}

const dedupe = (keys: string[]) => [...new Set(keys)];

export function registerSegments(app: OpenAPIHono<AppEnv>) {
  app.openapi(listSegments, async (c) => {
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const query = c.req.valid("query");
    const page = paginate(segments, "newest", query, (s: typeof segments.$inferSelect) => ({ t: s.createdAt.getTime(), id: s.id }));
    const rows = await getDb()
      .select()
      .from(segments)
      .where(
        and(
          eq(segments.projectId, project.id),
          query.q ? matchesQ(segments.key, segments.name, query.q) : undefined,
          query.updated_after ? gt(segments.updatedAt, new Date(query.updated_after)) : undefined,
          page.where,
        ),
      )
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatSegment), 200);
  });

  app.openapi(createSegment, async (c) => {
    authorize(c, "segments.write");
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const body = c.req.valid("json");
    const now = new Date();
    const segment = {
      id: newId("seg"),
      projectId: project.id,
      key: body.key,
      name: body.name,
      description: body.description ?? null,
      included: dedupe(body.included ?? []),
      excluded: dedupe(body.excluded ?? []),
      match: body.match ?? "all",
      conditions: (body.conditions ?? []) as Condition[],
      createdAt: now,
      updatedAt: now,
    };
    const event = newEvent(c.var.auth, {
      projectId: project.id,
      type: "segment.created",
      diff: { before: null, after: formatSegment(segment) },
    });
    const db = getDb();
    try {
      await db.batch([db.insert(segments).values(segment), db.insert(events).values(event)]);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError("conflict_error", "key_already_exists", `A segment with key "${body.key}" already exists in this project.`, "key");
      }
      throw err;
    }
    return c.json(formatSegment(segment), 201);
  });

  app.openapi(getSegment, async (c) => {
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    return c.json(formatSegment(await findSegment(project.id, params.segment)), 200);
  });

  app.openapi(updateSegment, async (c) => {
    authorize(c, "segments.write");
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    const segment = await findSegment(project.id, params.segment);
    const body = c.req.valid("json");

    // A segment change changes results wherever a rule uses it, so it needs
    // the same permission as changing those configs.
    for (const { env } of await configsUsing(project.id, segment.key)) authorizeConfigChange(c, env);

    const updated = {
      ...segment,
      name: body.name ?? segment.name,
      description: body.description === undefined ? segment.description : body.description,
      included: body.included ? dedupe(body.included) : segment.included,
      excluded: body.excluded ? dedupe(body.excluded) : segment.excluded,
      match: body.match ?? segment.match,
      conditions: (body.conditions ?? segment.conditions) as Condition[],
      updatedAt: new Date(),
    };
    const diff = diffOf(formatSegment(segment), formatSegment(updated));
    if (!diff) return c.json(formatSegment(segment), 200);
    const event = newEvent(c.var.auth, { projectId: project.id, type: "segment.updated", diff });
    const db = getDb();
    await db.batch([
      db
        .update(segments)
        .set({
          name: updated.name,
          description: updated.description,
          included: updated.included,
          excluded: updated.excluded,
          match: updated.match,
          conditions: updated.conditions,
          updatedAt: updated.updatedAt,
        })
        .where(eq(segments.id, segment.id)),
      db.insert(events).values(event),
    ]);
    return c.json(formatSegment(updated), 200);
  });

  app.openapi(deleteSegment, async (c) => {
    authorize(c, "segments.write");
    const params = c.req.valid("param");
    const project = await findProject(c.var.auth.sandboxId, params.project);
    const segment = await findSegment(project.id, params.segment);
    const [user] = await configsUsing(project.id, segment.key);
    if (user) {
      throw new ApiError(
        "conflict_error",
        "segment_in_use",
        `Segment "${segment.key}" is used by a rule of flag "${user.flagKey}" in "${user.env.key}". Remove it from that rule first.`,
      );
    }
    const event = newEvent(c.var.auth, {
      projectId: project.id,
      type: "segment.deleted",
      diff: { before: formatSegment(segment), after: null },
    });
    const db = getDb();
    await db.batch([db.delete(segments).where(eq(segments.id, segment.id)), db.insert(events).values(event)]);
    return c.body(null, 204);
  });
}
