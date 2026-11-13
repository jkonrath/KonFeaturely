import { and, eq, lt } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { getDb } from "@/db/client";
import { idempotencyKeys } from "@/db/schema";
import { clientIp } from "./client-ip";
import type { AppEnv } from "./env";
import { ApiError } from "./errors";
import { sha256Hex } from "./ids";
import { isUniqueViolation } from "./resolve";

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_KEY_LENGTH = 255;
// Evaluation has no side effects, so the spec doesn't offer Idempotency-Key there.
const SKIPPED_ROUTES = new Set(["/v1/evaluate", "/v1/evaluate/batch"]);

/**
 * Makes POST requests safe to retry. The first request with a given
 * Idempotency-Key runs normally and its response is saved; a retry with the
 * same key and the same request gets the saved response back with
 * `Idempotent-Replayed: true`. Keys are scoped to the sandbox (or to the
 * caller's IP for POST /v1/sandbox) and last 24 hours.
 */
export const idempotency: MiddlewareHandler<AppEnv> = async (c, next) => {
  const key = c.req.header("Idempotency-Key");
  const path = c.req.path.replace(/\/+$/, "");
  if (c.req.method !== "POST" || key === undefined || SKIPPED_ROUTES.has(path)) return next();

  if (key.length === 0 || key.length > MAX_KEY_LENGTH) {
    throw new ApiError("invalid_request_error", "invalid_parameter", `Idempotency-Key must be 1 to ${MAX_KEY_LENGTH} characters.`, "Idempotency-Key");
  }

  const auth = c.get("auth");
  const scope = auth ? `sbx:${auth.sandboxId}` : `ip:${clientIp(c) ?? "unknown"}`;
  const url = new URL(c.req.url);
  const requestHash = await sha256Hex(`${c.req.method} ${url.pathname}${url.search}\n${await c.req.text()}`);
  const db = getDb();
  const now = Date.now();
  const where = and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key));

  const [existing] = await db.select().from(idempotencyKeys).where(where).limit(1);
  if (existing && existing.createdAt.getTime() > now - IDEMPOTENCY_TTL_MS) {
    if (existing.requestHash !== requestHash) {
      throw new ApiError("validation_error", "idempotency_key_mismatch", "This idempotency key was already used with a different request. Use a new key.", "Idempotency-Key");
    }
    if (existing.status === "in_progress") {
      throw new ApiError("conflict_error", "idempotency_key_in_use", "A request with this idempotency key is still in progress. Retry it in a moment.", "Idempotency-Key");
    }
    return c.body(existing.responseBody ?? "", (existing.responseStatus ?? 200) as 200, {
      "Content-Type": "application/json",
      "Idempotent-Replayed": "true",
    });
  }

  // Claim the key. An expired row with the same key is replaced. If another
  // request claims it first, the unique constraint tells us.
  try {
    await db.batch([
      db.delete(idempotencyKeys).where(and(where, lt(idempotencyKeys.createdAt, new Date(now - IDEMPOTENCY_TTL_MS)))),
      db.insert(idempotencyKeys).values({ scope, key, requestHash, status: "in_progress", createdAt: new Date(now) }),
    ]);
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ApiError("conflict_error", "idempotency_key_in_use", "A request with this idempotency key is still in progress. Retry it in a moment.", "Idempotency-Key");
    }
    throw err;
  }

  try {
    await next();
  } catch (err) {
    await db.delete(idempotencyKeys).where(where);
    throw err;
  }

  if (c.res.status >= 500) {
    // Server errors aren't saved, so the client can retry with the same key.
    await db.delete(idempotencyKeys).where(where);
  } else {
    const responseBody = await c.res.clone().text();
    await db.update(idempotencyKeys).set({ status: "done", responseStatus: c.res.status, responseBody }).where(where);
  }

  // Expired keys are useless; clear them out now and then instead of on every request.
  if (Math.random() < 0.01) await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, new Date(now - IDEMPOTENCY_TTL_MS)));
};
