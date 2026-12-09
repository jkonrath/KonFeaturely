import { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { authenticate } from "./auth";
import { BROWSER_PATHS, browserCors } from "./cors";
import type { AppEnv } from "./env";
import { ApiError, errorResponse } from "./errors";
import { newId } from "./ids";
import { idempotency } from "./idempotency";
import { rateLimit } from "./rate-limit";
import { registerApiKeys } from "./routes/api-keys";
import { registerAuditLog } from "./routes/audit-log";
import { registerInvitations } from "./routes/invitations";
import { registerMembers } from "./routes/members";
import { registerOrganization } from "./routes/organization";
import { registerEnvironments } from "./routes/environments";
import { registerEvaluate } from "./routes/evaluate";
import { registerEvents } from "./routes/events";
import { registerFlagConfigs } from "./routes/flag-configs";
import { registerFlags } from "./routes/flags";
import { registerHealth } from "./routes/health";
import { registerProjects } from "./routes/projects";
import { registerSandbox } from "./routes/sandbox";
import { registerSegments } from "./routes/segments";
import { registerWebhooks } from "./routes/webhooks";
import { sweepDueDeliveries } from "@/webhooks/deliver";
import { sweepExpiredSandboxes } from "./sandbox-cleanup";

export type { AppEnv };

async function rawInput(c: Context, target: string): Promise<unknown> {
  if (target === "json") return c.req.json().catch(() => undefined);
  if (target === "query") return c.req.query();
  if (target === "param") return c.req.param();
  return undefined;
}

function valueAt(input: unknown, path: PropertyKey[]): unknown {
  return path.reduce<unknown>((obj, key) => (obj && typeof obj === "object" ? (obj as Record<PropertyKey, unknown>)[key] : undefined), input);
}

export function createApp() {
  const app = new OpenAPIHono<AppEnv>({
    // Requests that fail a route's Zod schema get the spec's 400 error shape.
    defaultHook: async (result, c) => {
      if (!result.success) {
        const issue = result.error.issues[0];
        const path = issue?.path ?? [];
        const param = path.length ? path.join(".") : null;
        const missing = path.length > 0 && valueAt(await rawInput(c, result.target), path) === undefined;
        return errorResponse(
          c,
          new ApiError(
            "invalid_request_error",
            missing ? "missing_parameter" : "invalid_parameter",
            missing ? `${param} is required.` : `${param ?? "The request"}: ${issue?.message ?? "is not valid"}.`,
            param,
          ),
        );
      }
    },
  });

  app.use("*", async (c, next) => {
    const requestId = newId("req");
    c.set("requestId", requestId);
    await next();
    c.header("X-Request-Id", requestId);
  });
  // Before auth, so browsers' preflight requests get an answer. See src/api/cors.ts.
  for (const path of BROWSER_PATHS) app.use(path, browserCors);
  app.use("/v1/*", authenticate, rateLimit, idempotency);
  // Webhook retries and expired-sandbox cleanup ride on API traffic; see
  // src/webhooks/deliver.ts and src/api/sandbox-cleanup.ts.
  app.use("/v1/*", async (c, next) => {
    await next();
    if (c.get("auth")) sweepDueDeliveries();
    if (c.get("auth") || (c.req.method === "POST" && c.req.path === "/v1/sandbox")) sweepExpiredSandboxes();
  });

  registerHealth(app);
  registerSandbox(app);
  registerOrganization(app);
  registerMembers(app);
  registerInvitations(app);
  registerApiKeys(app);
  registerProjects(app);
  registerEnvironments(app);
  registerFlags(app);
  registerSegments(app);
  registerFlagConfigs(app);
  registerEvaluate(app);
  registerWebhooks(app);
  registerEvents(app);
  registerAuditLog(app);

  app.notFound((c) =>
    errorResponse(
      c,
      new ApiError("not_found_error", "resource_not_found", `No endpoint ${c.req.method} ${c.req.path}.`),
    ),
  );

  app.onError((err, c) => {
    if (err instanceof ApiError) return errorResponse(c, err);
    // Hono throws a 400 HTTPException when a JSON body won't parse.
    if (err instanceof SyntaxError || (err instanceof HTTPException && err.status === 400)) {
      return errorResponse(c, new ApiError("invalid_request_error", "invalid_json", "The request body is not valid JSON."));
    }
    // Tag the log line with the request ID so it can be found from an error response.
    console.error(`[${c.get("requestId")}] ${c.req.method} ${c.req.path} failed:`, err);
    return errorResponse(c, new ApiError("api_error", "internal_error", "Something went wrong on our side."));
  });

  return app;
}

export const app = createApp();
