import { cors } from "hono/cors";

// Web pages on any site can call the endpoints a client key can use, so the
// TypeScript SDK works in a browser. Everything else stays closed to browsers:
// it needs a server key, which must never be shipped to a web page.
//
// Auth is a bearer token, not a cookie, so allowing every origin is safe and
// credentials are never allowed. Preflight (OPTIONS) requests are answered here,
// before authentication, because browsers send them without the API key.
export const BROWSER_PATHS = ["/v1/evaluate", "/v1/evaluate/batch", "/v1/health"] as const;

export const browserCors = cors({
  origin: "*",
  allowMethods: ["GET", "POST", "OPTIONS"],
  allowHeaders: ["Authorization", "Content-Type", "Idempotency-Key"],
  exposeHeaders: [
    "X-Request-Id",
    "X-RateLimit-Limit",
    "X-RateLimit-Remaining",
    "X-RateLimit-Reset",
    "Retry-After",
    "Idempotent-Replayed",
  ],
  maxAge: 86400,
});
