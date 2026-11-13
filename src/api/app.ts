import { OpenAPIHono } from "@hono/zod-openapi";
import { ApiError, errorResponse } from "./errors";
import { newId } from "./ids";
import { registerHealth } from "./routes/health";

export type AppEnv = { Variables: { requestId: string } };

export function createApp() {
  const app = new OpenAPIHono<AppEnv>({
    // Requests that fail a route's Zod schema get the spec's 400 error shape.
    defaultHook: (result, c) => {
      if (!result.success) {
        const issue = result.error.issues[0];
        const param = issue?.path.length ? issue.path.join(".") : null;
        const missing = issue?.code === "invalid_type" && issue.input === undefined;
        return errorResponse(
          c,
          new ApiError(
            "invalid_request_error",
            missing ? "missing_parameter" : "invalid_parameter",
            issue?.message ?? "The request is not valid.",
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

  registerHealth(app);

  app.notFound((c) =>
    errorResponse(
      c,
      new ApiError("not_found_error", "resource_not_found", `No endpoint ${c.req.method} ${c.req.path}.`),
    ),
  );

  app.onError((err, c) => {
    if (err instanceof ApiError) return errorResponse(c, err);
    if (err instanceof SyntaxError) {
      return errorResponse(c, new ApiError("invalid_request_error", "invalid_json", "The request body is not valid JSON."));
    }
    console.error(err);
    return errorResponse(c, new ApiError("api_error", "internal_error", "Something went wrong on our side."));
  });

  return app;
}

export const app = createApp();
