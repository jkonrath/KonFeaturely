import { and, eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { can, checkConfigChange, minimumRole, type Action } from "@/auth/permissions";
import { getDb } from "@/db/client";
import { apiKeys, sandboxes } from "@/db/schema";
import type { AppEnv, Auth } from "./env";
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

  // The dashboard calls the app in process as a signed-in member, after checking
  // the membership itself. Network requests have no env, so they can't set this.
  const dashboardAuth = (c.env as AppEnv["Bindings"] | undefined)?.dashboardAuth;
  if (dashboardAuth) {
    c.set("auth", dashboardAuth);
    return next();
  }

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
  if (!row.sandbox.claimedAt && row.sandbox.expiresAt.getTime() <= Date.now()) {
    throw new ApiError("authentication_error", "sandbox_expired", "This key's sandbox has expired. Create a new sandbox with POST /v1/sandbox.");
  }
  if (row.key.type === "client" && !CLIENT_KEY_ROUTES.has(route)) {
    throw new ApiError("permission_error", "client_key_not_allowed", "Client keys can only evaluate flags. Use a server key for this request.");
  }

  c.set("auth", {
    sandboxId: row.sandbox.id,
    keyId: row.key.id,
    keyType: row.key.type,
    role: keyRole(row.key),
    actor: { type: "api_key", id: row.key.id, name: row.key.name },
  });
  await next();
};

/** A key's role. Server keys written before roles existed are admin keys. */
export function keyRole(key: { type: "server" | "client"; role: "admin" | "editor" | "viewer" | null }) {
  return key.type === "server" ? (key.role ?? "admin") : null;
}

function roleError(auth: Auth, action: Action): never {
  const needed = minimumRole(action);
  if (auth.actor.type === "user") {
    const what = needed === "owner" ? "Only an owner can do this." : `This needs the ${needed} role or higher.`;
    throw new ApiError("permission_error", "insufficient_role", `Your role in this organization isn't allowed to do this. ${what}`);
  }
  const what = needed === "owner" ? "Only an owner can do this, in the dashboard." : `This needs the ${needed} role or higher.`;
  throw new ApiError("permission_error", "insufficient_role", `This API key's role isn't allowed to do this. ${what}`);
}

/** Throws a 403 `insufficient_role` unless the request's key can take the action. */
export function authorize(c: Context<AppEnv>, action: Action): Auth {
  const auth = c.var.auth;
  if (!auth.role || !can(auth.role, action)) roleError(auth, action);
  return auth;
}

/** Throws a 403 unless the request's key can change flag configs in this environment. */
export function authorizeConfigChange(c: Context<AppEnv>, env: { key: string; protected: boolean; allowedRoles: ("admin" | "editor")[] }) {
  const role = c.var.auth.role;
  const result = role ? checkConfigChange(role, env) : "role";
  if (result === "role") roleError(c.var.auth, "configs.write");
  if (result === "protected") {
    throw new ApiError(
      "permission_error",
      "environment_protected",
      `The ${env.key} environment is protected. Only owners${env.allowedRoles.length ? ` and ${env.allowedRoles.join(" or ")} roles` : ""} can change its flag configs.`,
    );
  }
}
