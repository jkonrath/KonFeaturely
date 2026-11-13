import type { Context } from "hono";

/** The caller's IP address from Vercel's forwarding headers, or null when there isn't one (as in tests). */
export function clientIp(c: Context): string | null {
  const forwarded = c.req.header("X-Forwarded-For")?.split(",")[0]?.trim();
  return forwarded || c.req.header("X-Real-IP")?.trim() || null;
}
