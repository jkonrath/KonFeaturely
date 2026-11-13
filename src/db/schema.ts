import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Timestamps are stored as Unix milliseconds and returned as ISO 8601 strings.
// Child rows are deleted explicitly by the API (see src/api/routes), so the
// schema doesn't rely on SQLite foreign-key enforcement being switched on.

export type FlagType = "boolean" | "string" | "number" | "json";
export type FlagValue = boolean | string | number | Record<string, unknown> | unknown[];
export type Variation = { key: string; name?: string | null; value: FlagValue };
export type RolloutWeight = { variation: string; weight: number };
export type Rollout = { bucket_by: string; weights: RolloutWeight[] };
export type RuleOperator = "in" | "not_in" | "contains" | "starts_with" | "ends_with" | "lt" | "lte" | "gt" | "gte";
export type Rule = {
  id: string;
  description: string | null;
  attribute: string;
  operator: RuleOperator;
  values: (string | number | boolean)[];
  variation: string | null;
  rollout: Rollout | null;
};

export const sandboxes = sqliteTable("sandboxes", {
  id: text("id").primaryKey(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    sandboxId: text("sandbox_id").notNull(),
    name: text("name"),
    type: text("type", { enum: ["server", "client"] }).notNull(),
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
