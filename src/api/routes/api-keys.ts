import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, isNull, ne } from "drizzle-orm";
import { getDb } from "@/db/client";
import { apiKeys } from "@/db/schema";
import { generateKeySecret } from "../auth";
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
          schema: z.strictObject({ type: z.enum(["server", "client"]), name: z.string().max(100).optional() }),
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
    const body = c.req.valid("json");
    const { secret, prefix, secretHash } = await generateKeySecret(body.type);
    const row = {
      id: newId("key"),
      sandboxId: c.var.auth.sandboxId,
      name: body.name ?? null,
      type: body.type,
      prefix,
      secretHash,
      createdAt: new Date(),
      revokedAt: null,
    };
    await getDb().insert(apiKeys).values(row);
    return c.json({ ...formatApiKey(row), secret }, 201);
  });

  app.openapi(revokeKey, async (c) => {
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
    await db.update(apiKeys).set({ revokedAt }).where(eq(apiKeys.id, key.id));
    return c.json(formatApiKey({ ...key, revokedAt }), 200);
  });
}
