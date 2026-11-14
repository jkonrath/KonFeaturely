import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, isNull, ne } from "drizzle-orm";
import { getDb } from "@/db/client";
import { apiKeys, events } from "@/db/schema";
import { diffOf, newEvent } from "@/webhooks/events";
import { authorize, generateKeySecret } from "../auth";
import type { AppEnv } from "../env";
import { ApiError } from "../errors";
import { formatApiKey } from "../format";
import { newId } from "../ids";
import { paginate, paginationQuery } from "../pagination";
import { ok } from "../schemas";

const listKeys = createRoute({
  method: "get",
  path: "/v1/api-keys",
  request: { query: z.object(paginationQuery) },
  responses: { 200: ok("A page of API keys.") },
});

const createKey = createRoute({
  method: "post",
  path: "/v1/api-keys",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            type: z.enum(["server", "client"]),
            name: z.string().max(100).optional(),
            role: z.enum(["admin", "editor", "viewer"]).optional(),
          }),
        },
      },
    },
  },
  responses: { 201: ok("The key was created.") },
});

const revokeKey = createRoute({
  method: "delete",
  path: "/v1/api-keys/{api_key}",
  request: { params: z.object({ api_key: z.string() }) },
  responses: { 200: ok("The key was revoked.") },
});

export function registerApiKeys(app: OpenAPIHono<AppEnv>) {
  app.openapi(listKeys, async (c) => {
    authorize(c, "api_keys.manage");
    const page = paginate(apiKeys, "newest", c.req.valid("query"), (k: typeof apiKeys.$inferSelect) => ({ t: k.createdAt.getTime(), id: k.id }));
    const rows = await getDb()
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.sandboxId, c.var.auth.sandboxId), page.where))
      .orderBy(...page.orderBy)
      .limit(page.fetch);
    return c.json(page.finish(rows, formatApiKey), 200);
  });

  app.openapi(createKey, async (c) => {
    authorize(c, "api_keys.manage");
    const body = c.req.valid("json");
    if (body.type === "client" && body.role !== undefined) {
      throw new ApiError("validation_error", "role_not_allowed", "Client keys can't have a role. Leave out role, or create a server key.", "role");
    }
    const { secret, prefix, secretHash } = await generateKeySecret(body.type);
    const row = {
      id: newId("key"),
      sandboxId: c.var.auth.sandboxId,
      name: body.name ?? null,
      type: body.type,
      role: body.type === "server" ? (body.role ?? "admin") : null,
      prefix,
      secretHash,
      createdAt: new Date(),
      revokedAt: null,
    };
    const event = newEvent(c.var.auth, { projectId: null, type: "api_key.created", diff: { before: null, after: formatApiKey(row) } });
    const db = getDb();
    await db.batch([db.insert(apiKeys).values(row), db.insert(events).values(event)]);
    return c.json({ ...formatApiKey(row), secret }, 201);
  });

  app.openapi(revokeKey, async (c) => {
    authorize(c, "api_keys.manage");
    const { api_key } = c.req.valid("param");
    const db = getDb();
    const [key] = await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.sandboxId, c.var.auth.sandboxId), eq(apiKeys.id, api_key)));
    if (!key) throw new ApiError("not_found_error", "resource_not_found", `No API key with ID "${api_key}".`, "api_key");
    if (key.revokedAt) return c.json(formatApiKey(key), 200);

    if (key.type === "server") {
      const others = await db
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(and(eq(apiKeys.sandboxId, key.sandboxId), eq(apiKeys.type, "server"), isNull(apiKeys.revokedAt), ne(apiKeys.id, key.id)))
        .limit(1);
      if (others.length === 0) {
        throw new ApiError("conflict_error", "last_server_key", "You can't revoke the last active server key. Create another server key first.");
      }
    }

    const revokedAt = new Date();
    const revoked = { ...key, revokedAt };
    const diff = diffOf(formatApiKey(key), formatApiKey(revoked));
    const event = newEvent(c.var.auth, { projectId: null, type: "api_key.revoked", diff: { before: { id: key.id, ...diff!.before }, after: { id: key.id, ...diff!.after } } });
    await db.batch([db.update(apiKeys).set({ revokedAt }).where(eq(apiKeys.id, key.id)), db.insert(events).values(event)]);
    return c.json(formatApiKey(revoked), 200);
  });
}
