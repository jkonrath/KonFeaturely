import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events, flagConfigs } from "@/db/schema";
import { diffOf, newEvent, publish } from "@/webhooks/events";
import { authorizeConfigChange } from "../auth";
import type { AppEnv, Auth } from "../env";
import { allowEmptyJsonBody } from "../empty-body";
import { checkConfig } from "../flag-rules";
import { formatFlagConfig } from "../format";
import { findEnvironment, findFlag, findProject, segmentKeys } from "../resolve";
import { ok, Rollout, RuleInput } from "../schemas";

const ConfigParams = z.object({ project: z.string(), flag: z.string(), environment: z.string() });
const PATH = "/v1/projects/{project}/flags/{flag}/environments/{environment}";

const getConfig = createRoute({
  method: "get",
  path: PATH,
  request: { params: ConfigParams },
  responses: { 200: ok("The flag config.") },
});

const replaceConfig = createRoute({
  method: "put",
  path: PATH,
  request: {
    params: ConfigParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            enabled: z.boolean(),
            default_variation: z.string(),
            off_variation: z.string(),
            rules: z.array(RuleInput).max(50).default([]),
            rollout: Rollout.nullable().optional(),
          }),
        },
      },
    },
  },
  responses: { 200: ok("The new flag config.") },
});

const toggleConfig = createRoute({
  method: "post",
  path: `${PATH}/toggle`,
  middleware: [allowEmptyJsonBody] as const,
  request: {
    params: ConfigParams,
    body: { required: false, content: { "application/json": { schema: z.strictObject({ enabled: z.boolean().optional() }) } } },
  },
  responses: { 200: ok("The updated flag config.") },
});

async function loadConfig(sandboxId: string, params: z.infer<typeof ConfigParams>) {
  const project = await findProject(sandboxId, params.project);
  const flag = await findFlag(project.id, params.flag);
  const env = await findEnvironment(project.id, params.environment);
  const [config] = await getDb()
    .select()
    .from(flagConfigs)
    .where(and(eq(flagConfigs.flagId, flag.id), eq(flagConfigs.environmentId, env.id)));
  return { project, flag, env, config };
}

/** Saves a changed config and records a flag.config.updated event if anything changed. */
async function saveConfig(
  auth: Auth,
  projectId: string,
  before: typeof flagConfigs.$inferSelect,
  after: typeof flagConfigs.$inferSelect,
) {
  const diff = diffOf(formatFlagConfig(before), formatFlagConfig(after));
  if (!diff) return before;
  const event = newEvent(auth, {
    projectId,
    type: "flag.config.updated",
    flagId: before.flagId,
    environmentId: before.environmentId,
    diff,
  });
  const db = getDb();
  await db.batch([
    db
      .update(flagConfigs)
      .set(after)
      .where(and(eq(flagConfigs.flagId, before.flagId), eq(flagConfigs.environmentId, before.environmentId))),
    db.insert(events).values(event),
  ]);
  await publish(event);
  return after;
}

export function registerFlagConfigs(app: OpenAPIHono<AppEnv>) {
  app.openapi(getConfig, async (c) => {
    const { config } = await loadConfig(c.var.auth.sandboxId, c.req.valid("param"));
    return c.json(formatFlagConfig(config), 200);
  });

  app.openapi(replaceConfig, async (c) => {
    const { project, flag, env, config } = await loadConfig(c.var.auth.sandboxId, c.req.valid("param"));
    authorizeConfigChange(c, env);
    const body = c.req.valid("json");
    const { rules, rollout } = checkConfig(flag.variations, body, await segmentKeys(project.id));
    const updated = {
      ...config,
      enabled: body.enabled,
      defaultVariation: body.default_variation,
      offVariation: body.off_variation,
      rules,
      rollout,
      updatedAt: new Date(),
    };
    const saved = await saveConfig(c.var.auth, project.id, config, updated);
    return c.json(formatFlagConfig(saved), 200);
  });

  app.openapi(toggleConfig, async (c) => {
    const { project, env, config } = await loadConfig(c.var.auth.sandboxId, c.req.valid("param"));
    authorizeConfigChange(c, env);
    // With no body, flip the current state.
    let body: { enabled?: boolean } = {};
    if (c.req.header("content-type")?.includes("application/json")) body = c.req.valid("json") ?? {};
    const enabled = body.enabled ?? !config.enabled;
    const updated = { ...config, enabled, updatedAt: new Date() };
    const saved = await saveConfig(c.var.auth, project.id, config, updated);
    return c.json(formatFlagConfig(saved), 200);
  });
}
