import { z } from "@hono/zod-openapi";

// Zod versions of the request schemas in openapi/konfeaturely.yaml. They
// validate input; the spec stays the source of truth, and the contract tests
// check responses against it.

export const ResourceKey = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,63}$/, "must be lowercase letters, digits, and hyphens, starting with a letter (64 characters at most)");

export const Name = z.string().min(1).max(100);

export const FlagValue = z.union([
  z.boolean(),
  z.string(),
  z.number(),
  z.record(z.string(), z.unknown()),
  z.array(z.unknown()),
]);

export const Variation = z.object({
  key: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "must be lowercase letters, digits, hyphens, and underscores"),
  name: z.string().nullable().optional(),
  value: FlagValue,
});

export const Tags = z.array(z.string().max(50)).max(20);

export const Rollout = z.object({
  bucket_by: z.string().min(1).default("key"),
  weights: z
    .array(z.object({ variation: z.string(), weight: z.number().int().min(0).max(100) }))
    .min(1),
});

export const ConditionOperator = z.enum(["in", "not_in", "contains", "starts_with", "ends_with", "lt", "lte", "gt", "gte"]);
export const RuleOperator = z.enum([...ConditionOperator.options, "in_segment", "not_in_segment"]);

export const RuleInput = z.strictObject({
  id: z.string().regex(/^rule_/).optional(),
  description: z.string().max(200).nullable().optional(),
  // Required for attribute operators; flag-rules.ts checks it (invalid_rule).
  attribute: z.string().min(1).nullable().optional(),
  operator: RuleOperator,
  values: z.array(z.union([z.string(), z.number(), z.boolean()])).min(1),
  variation: z.string().nullable().optional(),
  rollout: Rollout.nullable().optional(),
});

export const Json = { "application/json": { schema: z.any() } } as const;

/** A response entry whose body the contract tests check against the spec. */
export const ok = (description: string) => ({ description, content: Json });

export const Slug = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/, "must be 3 to 40 lowercase letters, digits, and hyphens, starting with a letter and not ending with a hyphen");

export const KeyRole = z.enum(["admin", "editor", "viewer"]);
