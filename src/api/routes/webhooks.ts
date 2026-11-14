import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { events, webhookDeliveries, webhooks } from "@/db/schema";
import { attemptDelivery } from "@/webhooks/deliver";
import { newEvent } from "@/webhooks/events";
import { checkWebhookUrl } from "@/webhooks/url";
import { runInBackground } from "../background";
import { authorize } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { formatDelivery, formatWebhook } from "../format";
import { newId, randomString } from "../ids";
import { paginate, paginationQuery } from "../pagination";
import { findProject } from "../resolve";
import { ok } from "../schemas";

const SubscribableEvent = z.enum(["flag.created", "flag.updated", "flag.archived", "flag.config.updated"]);
const EventList = z
  .array(SubscribableEvent)
  .min(1)
  .refine((list) => new Set(list).size === list.length, "must not repeat an event");

const ProjectParam = z.object({ project: z.string() });
const WebhookParams = z.object({ project: z.string(), webhook: z.string() });
const BASE = "/v1/projects/{project}/webhooks";

const listWebhooks = createRoute({
  method: "get",
  path: BASE,
  request: { params: ProjectParam, query: z.object(paginationQuery) },
  responses: { 200: ok("A page of webhook endpoints.") },
});

const createWebhook = createRoute({
  method: "post",
  path: BASE,
  request: {
    params: ProjectParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            url: z.url(),
            description: z.string().max(200).optional(),
            events: EventList,
            enabled: z.boolean().default(true),
          }),
        },
      },
    },
  },
  responses: { 201: ok("The webhook endpoint was created.") },
});

const getWebhook = createRoute({
  method: "get",
  path: `${BASE}/{webhook}`,
  request: { params: WebhookParams },
  responses: { 200: ok("The webhook endpoint.") },
});

const updateWebhook = createRoute({
  method: "patch",
  path: `${BASE}/{webhook}`,
  request: {
    params: WebhookParams,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            url: z.url().optional(),
            description: z.string().max(200).nullable().optional(),
            events: EventList.optional(),
            enabled: z.boolean().optional(),
          }),
        },
      },
    },
  },
  responses: { 200: ok("The updated webhook endpoint.") },
});

const deleteWebhook = createRoute({
  method: "delete",
  path: `${BASE}/{webhook}`,
  request: { params: WebhookParams },
  responses: { 204: { description: "The webhook endpoint was deleted." } },
});

const testWebhook = createRoute({
  method: "post",
  path: `${BASE}/{webhook}/test`,
  request: { params: WebhookParams },
  responses: { 202: ok("The test delivery was queued.") },
});

const listDeliveries = createRoute({
  method: "get",
  path: `${BASE}/{webhook}/deliveries`,
  request: {
    params: WebhookParams,
    query: z.object({ ...paginationQuery, status: z.enum(["pending", "succeeded", "failed"]).optional() }),
  },
  responses: { 200: ok("A page of deliveries.") },
});

const retryDelivery = createRoute({
  method: "post",
  path: `${BASE}/{webhook}/deliveries/{delivery}/retry`,
  request: { params: WebhookParams.extend({ delivery: z.string() }) },
  responses: { 202: ok("The retry was queued.") },
});

async function findWebhook(sandboxId: string, params: { project: string; webhook: string }) {
  const project = await findProject(sandboxId, params.project);
  const [hook] = await getDb()
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.projectId, project.id), eq(webhooks.id, params.webhook)))
    .limit(1);
  if (!hook) throw new ApiError("not_found_error", "resource_not_found", `No webhook endpoint with ID "${params.webhook}".`, "webhook");
  return { project, hook };
}

export function registerWebhooks(app: OpenAPIHono<AppEnv>) {
  app.openapi(listWebhooks, async (c) => {
    authorize(c, "webhooks.manage");
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const page = paginate(webhooks, "newest", c.req.valid("query"), (w: typeof webhooks.$inferSelect) => ({ t: w.createdAt.getTime(), id: w.id }));
    const rows = await getDb()
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.projectId, project.id), page.where))
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatWebhook), 200);
  });

  app.openapi(createWebhook, async (c) => {
    authorize(c, "webhooks.manage");
    const project = await findProject(c.var.auth.sandboxId, c.req.valid("param").project);
    const body = c.req.valid("json");
    checkWebhookUrl(body.url);
    const now = new Date();
    const hook = {
      id: newId("whk"),
      projectId: project.id,
      url: body.url,
      description: body.description ?? null,
      events: body.events,
      secret: `whsec_${randomString(24)}`,
      enabled: body.enabled,
      createdAt: now,
      updatedAt: now,
    };
    await getDb().insert(webhooks).values(hook);
    return c.json(formatWebhook(hook), 201);
  });

  app.openapi(getWebhook, async (c) => {
    authorize(c, "webhooks.manage");
    const { hook } = await findWebhook(c.var.auth.sandboxId, c.req.valid("param"));
    return c.json(formatWebhook(hook), 200);
  });

  app.openapi(updateWebhook, async (c) => {
    authorize(c, "webhooks.manage");
    const { hook } = await findWebhook(c.var.auth.sandboxId, c.req.valid("param"));
    const body = c.req.valid("json");
    if (body.url !== undefined) checkWebhookUrl(body.url);
    const updated = {
      ...hook,
      url: body.url ?? hook.url,
      description: body.description === undefined ? hook.description : body.description,
      events: body.events ?? hook.events,
      enabled: body.enabled ?? hook.enabled,
      updatedAt: new Date(),
    };
    await getDb().update(webhooks).set(updated).where(eq(webhooks.id, hook.id));
    return c.json(formatWebhook(updated), 200);
  });

  app.openapi(deleteWebhook, async (c) => {
    authorize(c, "webhooks.manage");
    const { hook } = await findWebhook(c.var.auth.sandboxId, c.req.valid("param"));
    const db = getDb();
    await db.batch([db.delete(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hook.id)), db.delete(webhooks).where(eq(webhooks.id, hook.id))]);
    return c.body(null, 204);
  });

  app.openapi(testWebhook, async (c) => {
    authorize(c, "webhooks.manage");
    const { project, hook } = await findWebhook(c.var.auth.sandboxId, c.req.valid("param"));
    // Test events are stored so the delivery can point at one, but the event log skips them.
    const event = newEvent(c.var.auth, { projectId: project.id, type: "webhook.test", diff: { before: null, after: null } });
    const now = new Date();
    const delivery = {
      id: newId("whd"),
      webhookId: hook.id,
      eventId: event.id,
      eventType: event.type,
      status: "pending" as const,
      attempts: 0,
      responseCode: null,
      createdAt: now,
      lastAttemptAt: null,
      nextAttemptAt: now,
    };
    const db = getDb();
    await db.batch([db.insert(events).values(event), db.insert(webhookDeliveries).values(delivery)]);
    runInBackground(() => attemptDelivery(delivery.id));
    return c.json(formatDelivery(delivery), 202);
  });

  app.openapi(listDeliveries, async (c) => {
    authorize(c, "webhooks.manage");
    const { hook } = await findWebhook(c.var.auth.sandboxId, c.req.valid("param"));
    const query = c.req.valid("query");
    const page = paginate(webhookDeliveries, "newest", query, (d: typeof webhookDeliveries.$inferSelect) => ({ t: d.createdAt.getTime(), id: d.id }));
    const rows = await getDb()
      .select()
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.webhookId, hook.id), query.status ? eq(webhookDeliveries.status, query.status) : undefined, page.where))
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatDelivery), 200);
  });

  app.openapi(retryDelivery, async (c) => {
    authorize(c, "webhooks.manage");
    const params = c.req.valid("param");
    const { hook } = await findWebhook(c.var.auth.sandboxId, params);
    const db = getDb();
    const [delivery] = await db
      .update(webhookDeliveries)
      .set({ status: "pending", nextAttemptAt: new Date() })
      .where(and(eq(webhookDeliveries.webhookId, hook.id), eq(webhookDeliveries.id, params.delivery)))
      .returning();
    if (!delivery) throw new ApiError("not_found_error", "resource_not_found", `No delivery with ID "${params.delivery}".`, "delivery");
    runInBackground(() => attemptDelivery(delivery.id));
    return c.json(formatDelivery(delivery), 202);
  });
}
