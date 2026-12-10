import { lt, sql } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { getDb } from "@/db/client";
import { rateLimits } from "@/db/schema";
import { clientIp } from "./client-ip";
import type { AppEnv } from "./env";
import { ApiError } from "./errors";

export const RATE_LIMIT_PER_MINUTE = 60;
const WINDOW_MS = 60_000;
const HOUR_MS = 60 * WINDOW_MS;

/** New sandboxes one IP address can create per hour. */
export const SANDBOXES_PER_IP_PER_HOUR = 10;
/** New sandboxes the whole site creates per hour, unless SANDBOX_HOURLY_LIMIT says otherwise. */
export const DEFAULT_SANDBOXES_PER_HOUR = 100;

/** Adds one to a bucket's count for a window and returns the new count. */
async function countHit(bucket: string, windowStart: number) {
  const [row] = await getDb()
    .insert(rateLimits)
    .values({ bucket, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [rateLimits.bucket, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } })
    .returning({ count: rateLimits.count });
  return row.count;
}

/** The site-wide hourly sandbox limit. SANDBOX_HOURLY_LIMIT=0 stops new sandboxes entirely. */
export function sandboxesPerHour(): number {
  const raw = process.env.SANDBOX_HOURLY_LIMIT?.trim();
  if (!raw) return DEFAULT_SANDBOXES_PER_HOUR;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_SANDBOXES_PER_HOUR;
}

/**
 * Caps how many sandboxes get created, on top of the per-minute limit, so
 * nobody can fill the database with them: 10 an hour per IP address, and
 * SANDBOX_HOURLY_LIMIT (default 100) an hour for the whole site. The site-wide
 * count only goes up for requests that pass the per-IP check, so one caller
 * can't use up everyone's allowance by retrying. Requests without an IP (tests,
 * in-process calls) aren't counted, like the per-minute limit.
 */
export async function limitSandboxCreation(c: Context<AppEnv>) {
  const ip = clientIp(c);
  if (!ip) return;
  const now = Date.now();
  const hourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
  const retryAfter = Math.max(1, Math.ceil((hourStart + HOUR_MS - now) / 1000));
  const refuse = (message: string) => {
    c.header("Retry-After", String(retryAfter));
    return new ApiError("rate_limit_error", "rate_limit_exceeded", message);
  };
  if ((await countHit(`sandbox-ip:${ip}`, hourStart)) > SANDBOXES_PER_IP_PER_HOUR) {
    throw refuse(`You can create ${SANDBOXES_PER_IP_PER_HOUR} sandboxes an hour. Try again in ${retryAfter} seconds.`);
  }
  if ((await countHit("sandbox-site", hourStart)) > sandboxesPerHour()) {
    throw refuse(`Too many sandboxes are being created right now. Try again in ${retryAfter} seconds.`);
  }
}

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
  const count = await countHit(bucket, windowStart);

  // Old windows are useless; clear them out now and then instead of on every
  // request. Keep the last hour, because sandbox creation counts by the hour.
  if (Math.random() < 0.01) await getDb().delete(rateLimits).where(lt(rateLimits.windowStart, windowStart - HOUR_MS));

  const resetMs = windowStart + WINDOW_MS;
  c.header("X-RateLimit-Limit", String(RATE_LIMIT_PER_MINUTE));
  c.header("X-RateLimit-Remaining", String(Math.max(0, RATE_LIMIT_PER_MINUTE - count)));
  c.header("X-RateLimit-Reset", String(resetMs / 1000));

  if (count > RATE_LIMIT_PER_MINUTE) {
    const retryAfter = Math.max(1, Math.ceil((resetMs - now) / 1000));
    c.header("Retry-After", String(retryAfter));
    throw new ApiError("rate_limit_error", "rate_limit_exceeded", `Too many requests. Try again in ${retryAfter} seconds.`);
  }
  await next();
};
