import { lt, sql } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { getDb } from "@/db/client";
import { rateLimits } from "@/db/schema";
import { clientIp } from "./client-ip";
import type { AppEnv } from "./env";
import { ApiError } from "./errors";

export const RATE_LIMIT_PER_MINUTE = 60;
const WINDOW_MS = 60_000;

/**
 * Fixed one-minute windows, counted in the database so every serverless
 * instance shares the same count. Authenticated requests count against their
 * API key; POST /v1/sandbox counts against the caller's IP address.
 * GET /v1/health isn't limited, and neither are the dashboard's in-process
 * calls (a page can make dozens at once, and sign-in has its own limits).
 */
export const rateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = c.get("auth");
  if (auth?.actor.type === "user") return next();
  const ip = clientIp(c);
  // Requests without a key or an IP (only the public routes, in tests) aren't counted.
  const bucket = auth ? `key:${auth.keyId}` : ip && c.req.method === "POST" ? `ip:${ip}` : null;
  if (!bucket) return next();

  const now = Date.now();
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const db = getDb();
  const [row] = await db
    .insert(rateLimits)
    .values({ bucket, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [rateLimits.bucket, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } })
    .returning({ count: rateLimits.count });

  // Old windows are useless; clear them out now and then instead of on every request.
  if (Math.random() < 0.01) await db.delete(rateLimits).where(lt(rateLimits.windowStart, windowStart));

  const resetMs = windowStart + WINDOW_MS;
  c.header("X-RateLimit-Limit", String(RATE_LIMIT_PER_MINUTE));
  c.header("X-RateLimit-Remaining", String(Math.max(0, RATE_LIMIT_PER_MINUTE - row.count)));
  c.header("X-RateLimit-Reset", String(resetMs / 1000));

  if (row.count > RATE_LIMIT_PER_MINUTE) {
    const retryAfter = Math.max(1, Math.ceil((resetMs - now) / 1000));
    c.header("Retry-After", String(retryAfter));
    throw new ApiError("rate_limit_error", "rate_limit_exceeded", `Too many requests. Try again in ${retryAfter} seconds.`);
  }
  await next();
};
