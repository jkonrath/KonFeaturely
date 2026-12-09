import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Timestamps are stored as Unix milliseconds and returned as ISO 8601 strings.
// Child rows are deleted explicitly by the API (see src/api/routes), so the
// schema doesn't rely on SQLite foreign-key enforcement being switched on.

export type FlagType = "boolean" | "string" | "number" | "json";
export type FlagValue = boolean | string | number | Record<string, unknown> | unknown[];
export type Variation = { key: string; name?: string | null; value: FlagValue };
export type RolloutWeight = { variation: string; weight: number };
export type Rollout = { bucket_by: string; weights: RolloutWeight[] };
export type ConditionOperator = "in" | "not_in" | "contains" | "starts_with" | "ends_with" | "lt" | "lte" | "gt" | "gte";
export type SegmentOperator = "in_segment" | "not_in_segment";
export type RuleOperator = ConditionOperator | SegmentOperator;
export type Condition = { attribute: string; operator: ConditionOperator; values: (string | number | boolean)[] };
export type Rule = {
  id: string;
  description: string | null;
  // Null for the segment operators, whose values are segment keys.
  attribute: string | null;
  operator: RuleOperator;
  values: (string | number | boolean)[];
  variation: string | null;
  rollout: Rollout | null;
};

export type Role = "owner" | "admin" | "editor" | "viewer";
export type KeyRole = Exclude<Role, "owner">;
export type ActorType = "user" | "api_key";

// The organization table. It's still called `sandboxes` (and children still
// point at it with `sandbox_id`) because previews and production share one
// database, and renaming would break the deployed code mid-migration. A sandbox
// is an organization with `claimed_at` null. `expires_at` only applies while it's
// unclaimed. See .claude/docs/phase-2-accounts.md.
export const sandboxes = sqliteTable(
  "sandboxes",
  {
    id: text("id").primaryKey(),
    // Null only on rows written by pre-Phase 2 code; format.ts derives one.
    slug: text("slug"),
    name: text("name").notNull().default("Sandbox"),
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // Phase 2 code keeps this in step with updates; older rows fall back to created_at.
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [uniqueIndex("sandboxes_slug").on(t.slug)],
);
export const organizations = sandboxes;

// Shaped like Better Auth's user model, so the auth step can point Better Auth
// at this table instead of creating its own.
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    email: text("email").notNull(),
    emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
    image: text("image"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [uniqueIndex("users_email").on(t.email)],
);

// Better Auth's session, account, verification, and rate limit models. Better
// Auth reads and writes these through its Drizzle adapter (src/auth/auth.ts);
// nothing else should. Property names must stay as Better Auth expects them.
export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    token: text("token").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [uniqueIndex("sessions_token").on(t.token), index("sessions_user").on(t.userId)],
);

// One row per sign-in method a user has linked, such as GitHub.
export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("accounts_user").on(t.userId), index("accounts_provider").on(t.providerId, t.accountId)],
);

// Short-lived tokens, such as the one in an emailed sign-in link.
export const verifications = sqliteTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("verifications_identifier").on(t.identifier)],
);

// Better Auth's own rate limiting for sign-in routes (separate from rate_limits,
// which counts API requests per key).
export const authRateLimits = sqliteTable(
  "auth_rate_limits",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    count: integer("count").notNull(),
    lastRequest: integer("last_request").notNull(),
  },
  (t) => [uniqueIndex("auth_rate_limits_key").on(t.key)],
);

export const members = sqliteTable(
  "members",
  {
    id: text("id").primaryKey(),
    sandboxId: text("sandbox_id").notNull(),
    userId: text("user_id").notNull(),
    role: text("role", { enum: ["owner", "admin", "editor", "viewer"] }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [uniqueIndex("members_sandbox_user").on(t.sandboxId, t.userId), index("members_sandbox_created").on(t.sandboxId, t.createdAt)],
);

// An invitation's status is worked out from its timestamps (see format.ts).
export const invitations = sqliteTable(
  "invitations",
  {
    id: text("id").primaryKey(),
    sandboxId: text("sandbox_id").notNull(),
    email: text("email").notNull(),
    role: text("role", { enum: ["admin", "editor", "viewer"] }).notNull(),
    // SHA-256 of the token in the emailed link. The token itself is never stored.
    tokenHash: text("token_hash").notNull(),
    inviterType: text("inviter_type", { enum: ["user", "api_key"] }).notNull(),
    inviterId: text("inviter_id").notNull(),
    inviterName: text("inviter_name"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  },
  (t) => [uniqueIndex("invitations_token_hash").on(t.tokenHash), index("invitations_sandbox_created").on(t.sandboxId, t.createdAt)],
);

export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    sandboxId: text("sandbox_id").notNull(),
    name: text("name"),
    type: text("type", { enum: ["server", "client"] }).notNull(),
    // Server keys only. Null on server keys written by pre-Phase 2 code, which
    // means admin.
    role: text("role", { enum: ["admin", "editor", "viewer"] }),
    prefix: text("prefix").notNull(),
    // SHA-256 of the secret. The secret itself is never stored.
    secretHash: text("secret_hash").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  },
  (t) => [uniqueIndex("api_keys_secret_hash").on(t.secretHash), index("api_keys_sandbox").on(t.sandboxId, t.createdAt)],
);

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    sandboxId: text("sandbox_id").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [uniqueIndex("projects_sandbox_key").on(t.sandboxId, t.key)],
);

export const environments = sqliteTable(
  "environments",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    protected: integer("protected", { mode: "boolean" }).notNull().default(false),
    allowedRoles: text("allowed_roles", { mode: "json" }).$type<("admin" | "editor")[]>().notNull().default([]),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [uniqueIndex("environments_project_key").on(t.projectId, t.key)],
);

export const flags = sqliteTable(
  "flags",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    type: text("type", { enum: ["boolean", "string", "number", "json"] }).notNull(),
    variations: text("variations", { mode: "json" }).$type<Variation[]>().notNull(),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull(),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [uniqueIndex("flags_project_key").on(t.projectId, t.key)],
);

export const flagConfigs = sqliteTable(
  "flag_configs",
  {
    flagId: text("flag_id").notNull(),
    environmentId: text("environment_id").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
    defaultVariation: text("default_variation").notNull(),
    offVariation: text("off_variation").notNull(),
    rules: text("rules", { mode: "json" }).$type<Rule[]>().notNull(),
    rollout: text("rollout", { mode: "json" }).$type<Rollout | null>(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.flagId, t.environmentId] }), index("flag_configs_environment").on(t.environmentId)],
);

// A reusable group of contexts in a project, the same in every environment.
// Flag rules point at segments by key (keys never change). See
// .claude/docs/segments.md.
export const segments = sqliteTable(
  "segments",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    included: text("included", { mode: "json" }).$type<string[]>().notNull(),
    excluded: text("excluded", { mode: "json" }).$type<string[]>().notNull(),
    match: text("match", { enum: ["all", "any"] }).notNull(),
    conditions: text("conditions", { mode: "json" }).$type<Condition[]>().notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [uniqueIndex("segments_project_key").on(t.projectId, t.key)],
);

// One row per API key (or client IP, for unauthenticated routes) per minute.
export const rateLimits = sqliteTable(
  "rate_limits",
  {
    bucket: text("bucket").notNull(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.bucket, t.windowStart] }), index("rate_limits_window").on(t.windowStart)],
);

// Saved responses for POST requests sent with an Idempotency-Key header.
// Rows older than 24 hours are ignored and cleaned up.
export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    status: text("status", { enum: ["in_progress", "done"] }).notNull(),
    responseStatus: integer("response_status"),
    responseBody: text("response_body"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.key] }), index("idempotency_keys_created").on(t.createdAt)],
);

export const EVENT_TYPES = [
  "flag.created",
  "flag.updated",
  "flag.archived",
  "flag.config.updated",
  "environment.protection.updated",
  "organization.updated",
  "organization.claimed",
  "member.added",
  "member.updated",
  "member.removed",
  "invitation.created",
  "invitation.revoked",
  "api_key.created",
  "api_key.revoked",
  "segment.created",
  "segment.updated",
  "segment.deleted",
  "webhook.test",
] as const;

// The audit log. `webhook.test` events are stored too (deliveries point at
// them) but never listed. `sandbox_id` and the actor columns are null on rows
// written by pre-Phase 2 code; the audit log and format.ts handle that.
export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    sandboxId: text("sandbox_id"),
    projectId: text("project_id"),
    type: text("type", { enum: EVENT_TYPES }).notNull(),
    flagId: text("flag_id"),
    environmentId: text("environment_id"),
    actorType: text("actor_type", { enum: ["user", "api_key"] }),
    actorId: text("actor_id"),
    actorName: text("actor_name"),
    actorKeyId: text("actor_key_id"),
    diff: text("diff", { mode: "json" }).$type<EventDiff>().notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("events_project_created").on(t.projectId, t.createdAt), index("events_sandbox_created").on(t.sandboxId, t.createdAt)],
);

export type EventDiff = { before: Record<string, unknown> | null; after: Record<string, unknown> | null };
export type EventType = (typeof events.$inferSelect)["type"];
export type SubscribableEventType = "flag.created" | "flag.updated" | "flag.archived" | "flag.config.updated";

export const webhooks = sqliteTable(
  "webhooks",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    url: text("url").notNull(),
    description: text("description"),
    events: text("events", { mode: "json" }).$type<SubscribableEventType[]>().notNull(),
    secret: text("secret").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("webhooks_project").on(t.projectId)],
);

export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: text("id").primaryKey(),
    webhookId: text("webhook_id").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").$type<EventType>().notNull(),
    status: text("status", { enum: ["pending", "succeeded", "failed"] }).notNull(),
    attempts: integer("attempts").notNull(),
    responseCode: integer("response_code"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    lastAttemptAt: integer("last_attempt_at", { mode: "timestamp_ms" }),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("webhook_deliveries_webhook_created").on(t.webhookId, t.createdAt),
    index("webhook_deliveries_due").on(t.status, t.nextAttemptAt),
  ],
);
