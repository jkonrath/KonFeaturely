// The API's response shapes, as the dashboard reads them. These mirror the
// schemas in openapi/konfeaturely.yaml, which is the source of truth.

import type { KeyRole, Role } from "@/db/schema";

export type { KeyRole, Role };

export type List<T> = { data: T[]; has_more: boolean; next_cursor: string | null };

export type ApiErrorBody = { type: string; code: string; message: string; param: string | null; request_id: string };

export type Organization = { id: string; slug: string; name: string; claimed: boolean; expires_at: string | null; created_at: string; updated_at: string };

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

export const OPERATORS = ["in", "not_in", "contains", "starts_with", "ends_with", "lt", "lte", "gt", "gte"] as const;
export type Operator = (typeof OPERATORS)[number];

export type Rollout = { bucket_by?: string; weights: { variation: string; weight: number }[] };

export type Rule = {
  id?: string;
  description: string | null;
  attribute: string;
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
