import { and, eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { getDb } from "@/db/client";
import { apiKeys, sandboxes } from "@/db/schema";
import type { AppEnv } from "./env";
import { ApiError } from "./errors";
import { randomString, sha256Hex } from "./ids";

const PUBLIC_ROUTES = new Set(["GET /v1/health", "POST /v1/sandbox"]);
const CLIENT_KEY_ROUTES = new Set(["POST /v1/evaluate", "POST /v1/evaluate/batch"]);

const SECRET_PREFIX = { server: "kf_sk_", client: "kf_ck_" } as const;

/** Makes a new key secret, the prefix shown in listings, and the hash we store. */
export async function generateKeySecret(type: "server" | "client") {
  const secret = SECRET_PREFIX[type] + randomString(32);
  return { secret, prefix: secret.slice(0, 10), secretHash: await sha256Hex(secret) };
}

export const authenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const route = `${c.req.method} ${c.req.path.replace(/\/+$/, "")}`;
  if (PUBLIC_ROUTES.has(route) || c.req.method === "OPTIONS") return next();

  const header = c.req.header("Authorization");
  if (!header) {
    throw new ApiError("authentication_error", "missing_api_key", "Send an API key in the Authorization header: `Authorization: Bearer kf_sk_...`.");
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) {
    throw new ApiError("authentication_error", "invalid_api_key", "The Authorization header must be `Bearer` followed by an API key.");
  }

  const secretHash = await sha256Hex(match[1]);
  const [row] = await getDb()
    .select({ key: apiKeys, sandbox: sandboxes })
    .from(apiKeys)
    .innerJoin(sandboxes, eq(sandboxes.id, apiKeys.sandboxId))
    .where(and(eq(apiKeys.secretHash, secretHash)))
    .limit(1);

  if (!row) {
    throw new ApiError("authentication_error", "invalid_api_key", "The API key is not valid. Check that you copied the whole key.");
  }
  if (row.key.revokedAt) {
    throw new ApiError("authentication_error", "revoked_api_key", "This API key was revoked. Use another key or create a new one.");
  }
  if (row.sandbox.expiresAt.getTime() <= Date.now()) {
    throw new ApiError("authentication_error", "sandbox_expired", "This key's sandbox has expired. Create a new sandbox with POST /v1/sandbox.");
  }
  if (row.key.type === "client" && !CLIENT_KEY_ROUTES.has(route)) {
    throw new ApiError("permission_error", "client_key_not_allowed", "Client keys can only evaluate flags. Use a server key for this request.");
  }

  c.set("auth", { sandboxId: row.sandbox.id, keyId: row.key.id, keyType: row.key.type });
  await next();
};
