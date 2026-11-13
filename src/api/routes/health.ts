import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv } from "../app";

export const API_VERSION = "1.0.0";

const HealthSchema = z.object({
  status: z.literal("ok"),
  version: z.string(),
});

const route = createRoute({
  method: "get",
  path: "/v1/health",
  responses: {
    200: {
      description: "The API is up.",
      content: { "application/json": { schema: HealthSchema } },
    },
  },
});

export function registerHealth(app: OpenAPIHono<AppEnv>) {
  app.openapi(route, (c) => c.json({ status: "ok" as const, version: API_VERSION }, 200));
}
