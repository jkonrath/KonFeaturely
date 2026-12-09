// The API's response shapes, as the dashboard reads them. These mirror the
// schemas in openapi/konfeaturely.yaml, which is the source of truth.

import type { KeyRole, Role } from "@/db/schema";

export type { KeyRole, Role };

export type List<T> = { data: T[]; has_more: boolean; next_cursor: string | null };

export type ApiErrorBody = { type: string; code: string; message: string; param: string | null; request_id: string };

export type Organization = { id: string; slug: string; name: string; claimed: boolean; claimed_at: string | null; expires_at: string | null; created_at: string; updated_at: string };

export type Project = { id: string; key: string; name: string; created_at: string; updated_at: string };

export type Protection = { enabled: boolean; allowed_roles: ("admin" | "editor")[] };

export type Environment = { id: string; project_id: string; key: string; name: string; protection: Protection; created_at: string; updated_at: string };

export type FlagType = "boolean" | "string" | "number" | "json";

export type FlagValue = boolean | string | number | Record<string, unknown> | unknown[];

export type Variation = { key: string; name?: string | null; value: FlagValue };

export type Flag = {
  id: string;
  project_id: string;
  key: string;
  name: string;
  description: string | null;
  type: FlagType;
  variations: Variation[];
  tags: string[];
  archived: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export const OPERATORS = ["in", "not_in", "contains", "starts_with", "ends_with", "lt", "lte", "gt", "gte", "in_segment", "not_in_segment"] as const;
export type Operator = (typeof OPERATORS)[number];

export const CONDITION_OPERATORS = ["in", "not_in", "contains", "starts_with", "ends_with", "lt", "lte", "gt", "gte"] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];
export type Condition = { attribute: string; operator: ConditionOperator; values: (string | number | boolean)[] };

export type Segment = {
  id: string;
  project_id: string;
  key: string;
  name: string;
  description: string | null;
  included: string[];
  excluded: string[];
  match: "all" | "any";
  conditions: Condition[];
  created_at: string;
  updated_at: string;
};

export type Rollout = { bucket_by?: string; weights: { variation: string; weight: number }[] };

export type Rule = {
  id?: string;
  description: string | null;
  /** Null for the segment operators. */
  attribute: string | null;
  operator: Operator;
  values: (string | number | boolean)[];
  variation: string | null;
  rollout: Rollout | null;
};

export type FlagConfig = {
  flag_id: string;
  environment_id: string;
  enabled: boolean;
  default_variation: string;
  off_variation: string;
  rules: Rule[];
  rollout: Rollout | null;
  updated_at: string;
};

export type Actor = { type: "user" | "api_key"; id: string; name: string | null };

export type ApiKey = {
  id: string;
  name: string | null;
  type: "server" | "client";
  role: KeyRole | null;
  prefix: string;
  created_at: string;
  revoked_at: string | null;
};

export type ApiKeyWithSecret = ApiKey & { secret: string };

export type Member = { id: string; user: { id: string; email: string; name: string | null }; role: Role; created_at: string; updated_at: string };

export type Invitation = {
  id: string;
  email: string;
  role: KeyRole;
  status: "pending" | "accepted" | "revoked" | "expired";
  invited_by: Actor;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
};

export const SUBSCRIBABLE_EVENTS = ["flag.created", "flag.updated", "flag.archived", "flag.config.updated"] as const;

export type Webhook = {
  id: string;
  project_id: string;
  url: string;
  description: string | null;
  events: (typeof SUBSCRIBABLE_EVENTS)[number][];
  secret: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type WebhookDelivery = {
  id: string;
  webhook_id: string;
  event_id: string;
  event_type: string;
  status: "pending" | "succeeded" | "failed";
  attempts: number;
  response_code: number | null;
  created_at: string;
  last_attempt_at: string | null;
  next_attempt_at: string | null;
};

export type AuditEvent = {
  id: string;
  type: string;
  project_id: string | null;
  flag_id: string | null;
  environment_id: string | null;
  actor: Actor;
  actor_key_id: string | null;
  diff: { before: Record<string, unknown> | null; after: Record<string, unknown> | null };
  created_at: string;
};
