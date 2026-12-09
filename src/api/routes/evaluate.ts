import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { flagConfigs, flags, type FlagValue as FlagValueType, type Rule } from "@/db/schema";
import { evaluate, type Context, type Segments } from "@/eval/engine";
import { segmentsUsedBy } from "../flag-rules";
import type { AppEnv } from "../env";
import { findEnvironment, findFlagOrNull, findProject, segmentsByKey } from "../resolve";
import { FlagValue, ok } from "../schemas";

const ContextSchema = z.object({
  key: z.string().min(1),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(),
});

const evaluateOne = createRoute({
  method: "post",
  path: "/v1/evaluate",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            project: z.string(),
            environment: z.string(),
            flag: z.string(),
            context: ContextSchema,
            default_value: FlagValue.nullable().optional(),
          }),
        },
      },
    },
  },
  responses: { 200: ok("The evaluation result.") },
});

const evaluateBatch = createRoute({
  method: "post",
  path: "/v1/evaluate/batch",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            project: z.string(),
            environment: z.string(),
            context: ContextSchema,
            flags: z.array(z.string()).max(100).optional(),
          }),
        },
      },
    },
  },
  responses: { 200: ok("One result per flag.") },
});

async function configFor(flagId: string, environmentId: string) {
  const [config] = await getDb()
    .select()
    .from(flagConfigs)
    .where(and(eq(flagConfigs.flagId, flagId), eq(flagConfigs.environmentId, environmentId)));
  return config ?? null;
}

/** Loads the project's segments, but only when a rule needs them. */
async function segmentsFor(projectId: string, configs: ({ rules: Rule[] } | null)[]): Promise<Segments> {
  const needed = configs.some((c) => c && segmentsUsedBy(c).size > 0);
  return needed ? segmentsByKey(projectId) : new Map();
}

export function registerEvaluate(app: OpenAPIHono<AppEnv>) {
  app.openapi(evaluateOne, async (c) => {
    const body = c.req.valid("json");
    const project = await findProject(c.var.auth.sandboxId, body.project, "project");
    const env = await findEnvironment(project.id, body.environment, "environment");
    const flag = await findFlagOrNull(project.id, body.flag);
    const config = flag ? await configFor(flag.id, env.id) : null;
    const result = evaluate(
      body.flag,
      flag && { key: flag.key, variations: flag.variations, archived: flag.archivedAt !== null },
      config,
      body.context as Context,
      (body.default_value ?? null) as FlagValueType | null,
      await segmentsFor(project.id, [config]),
    );
    return c.json(result, 200);
  });

  app.openapi(evaluateBatch, async (c) => {
    const body = c.req.valid("json");
    const project = await findProject(c.var.auth.sandboxId, body.project, "project");
    const env = await findEnvironment(project.id, body.environment, "environment");
    const db = getDb();

    const rows = await db
      .select({ flag: flags, config: flagConfigs })
      .from(flags)
      .innerJoin(flagConfigs, and(eq(flagConfigs.flagId, flags.id), eq(flagConfigs.environmentId, env.id)))
      .where(and(eq(flags.projectId, project.id), isNull(flags.archivedAt), body.flags ? inArray(flags.key, body.flags) : undefined))
      .orderBy(asc(flags.key));

    const context = body.context as Context;
    const segments = await segmentsFor(project.id, rows.map((r) => r.config));
    const byKey = new Map(rows.map((r) => [r.flag.key, r]));
    const keys = body.flags ?? rows.map((r) => r.flag.key);
    const data = keys.map((key) => {
      const row = byKey.get(key);
      return evaluate(key, row ? { key, variations: row.flag.variations, archived: false } : null, row?.config ?? null, context, null, segments);
    });
    return c.json({ data }, 200);
  });
}
