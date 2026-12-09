import { createHash } from "node:crypto";
import type { Condition, ConditionOperator, FlagValue, Rollout, Rule, Variation } from "@/db/schema";

// Flag evaluation, kept free of HTTP and the database so it's easy to test
// and easy to explain. The order is the one the docs describe:
//
//   1. Flag missing or archived -> FLAG_NOT_FOUND (the caller's default value)
//   2. Flag off in the environment -> OFF (the off variation)
//   3. Rules, top to bottom; the first match wins -> RULE_MATCH. A rule checks
//      an attribute, or segment membership (in_segment / not_in_segment).
//   4. The environment's rollout, if there is one -> ROLLOUT
//   5. Otherwise -> DEFAULT (the default variation)

export type AttributeValue = string | number | boolean | string[];
export type Context = { key: string; attributes?: Record<string, AttributeValue> };
export type Reason = "RULE_MATCH" | "ROLLOUT" | "DEFAULT" | "OFF" | "FLAG_NOT_FOUND";

export type EvaluableFlag = { key: string; variations: Variation[]; archived: boolean };
export type EvaluableConfig = {
  enabled: boolean;
  defaultVariation: string;
  offVariation: string;
  rules: Rule[];
  rollout: Rollout | null;
};

/** A segment as the engine needs it. See segmentContains(). */
export type EvaluableSegment = {
  included: string[];
  excluded: string[];
  match: "all" | "any";
  conditions: Condition[];
};
/** The project's segments, by key. */
export type Segments = ReadonlyMap<string, EvaluableSegment>;

export type EvaluationResult = {
  flag: string;
  value: FlagValue | null;
  variation: string | null;
  reason: Reason;
  rule_id: string | null;
};

/** The attribute a rule or rollout reads. `key` means the context key. */
export function attributeOf(context: Context, name: string): AttributeValue | undefined {
  if (name === "key") return context.key;
  return context.attributes?.[name];
}

function compare(operator: ConditionOperator, actual: string | number | boolean, expected: string | number | boolean): boolean {
  switch (operator) {
    case "in":
    case "not_in":
      return actual === expected;
    case "contains":
      return typeof actual === "string" && typeof expected === "string" && actual.includes(expected);
    case "starts_with":
      return typeof actual === "string" && typeof expected === "string" && actual.startsWith(expected);
    case "ends_with":
      return typeof actual === "string" && typeof expected === "string" && actual.endsWith(expected);
    case "lt":
      return typeof actual === "number" && typeof expected === "number" && actual < expected;
    case "lte":
      return typeof actual === "number" && typeof expected === "number" && actual <= expected;
    case "gt":
      return typeof actual === "number" && typeof expected === "number" && actual > expected;
    case "gte":
      return typeof actual === "number" && typeof expected === "number" && actual >= expected;
  }
}

/**
 * Whether an attribute condition matches. It matches if the comparison holds
 * for any of its values (for `not_in`, if the attribute equals none of them).
 * A list attribute matches if any of its items does. A missing attribute never
 * matches.
 */
export function conditionMatches(condition: Condition, context: Context): boolean {
  const actual = attributeOf(context, condition.attribute);
  if (actual === undefined || actual === null) return false;
  const items = Array.isArray(actual) ? actual : [actual];
  const anyMatch = items.some((item) => condition.values.some((expected) => compare(condition.operator, item, expected)));
  return condition.operator === "not_in" ? !anyMatch : anyMatch;
}

/**
 * Whether a context is in a segment: its key is included, or it isn't
 * excluded and the conditions match (all or any of them). A segment with no
 * conditions holds only its included keys.
 */
export function segmentContains(segment: EvaluableSegment, context: Context): boolean {
  if (segment.included.includes(context.key)) return true;
  if (segment.excluded.includes(context.key)) return false;
  if (segment.conditions.length === 0) return false;
  return segment.match === "any"
    ? segment.conditions.some((c) => conditionMatches(c, context))
    : segment.conditions.every((c) => conditionMatches(c, context));
}

/**
 * Whether a rule matches. Segment rules match if the context is in any of the
 * named segments (`in_segment`) or in none of them (`not_in_segment`). A
 * segment that doesn't exist holds nobody. Other rules are attribute
 * conditions.
 */
export function ruleMatches(rule: Pick<Rule, "attribute" | "operator" | "values">, context: Context, segments: Segments = new Map()): boolean {
  if (rule.operator === "in_segment" || rule.operator === "not_in_segment") {
    const inAny = rule.values.some((key) => {
      const segment = segments.get(String(key));
      return segment ? segmentContains(segment, context) : false;
    });
    return rule.operator === "in_segment" ? inAny : !inAny;
  }
  if (rule.attribute == null) return false;
  return conditionMatches({ attribute: rule.attribute, operator: rule.operator, values: rule.values }, context);
}

/**
 * Where a context lands for a flag, from 0 (inclusive) to 100 (exclusive).
 * It's the first 32 bits of SHA-256("<flag key>.<bucket value>"), scaled to
 * 0-100, so the same flag and value always give the same bucket.
 */
export function bucket(flagKey: string, value: string): number {
  const hash = createHash("sha256").update(`${flagKey}.${value}`).digest();
  return (hash.readUInt32BE(0) / 0x1_0000_0000) * 100;
}

/** Picks a variation from a rollout. Falls back to the context key if the bucket_by attribute is missing. */
export function rolloutVariation(flagKey: string, rollout: Rollout, context: Context): string {
  const raw = attributeOf(context, rollout.bucket_by ?? "key") ?? context.key;
  const b = bucket(flagKey, Array.isArray(raw) ? raw.join(",") : String(raw));
  let upTo = 0;
  for (const w of rollout.weights) {
    upTo += w.weight;
    if (b < upTo) return w.variation;
  }
  return rollout.weights[rollout.weights.length - 1].variation;
}

export function evaluate(
  requestedFlag: string,
  flag: EvaluableFlag | null,
  config: EvaluableConfig | null,
  context: Context,
  defaultValue: FlagValue | null = null,
  segments: Segments = new Map(),
): EvaluationResult {
  if (!flag || flag.archived || !config) {
    return { flag: requestedFlag, value: defaultValue, variation: null, reason: "FLAG_NOT_FOUND", rule_id: null };
  }

  const serve = (variation: string, reason: Reason, ruleId: string | null = null): EvaluationResult => ({
    flag: flag.key,
    value: flag.variations.find((v) => v.key === variation)?.value ?? null,
    variation,
    reason,
    rule_id: ruleId,
  });

  if (!config.enabled) return serve(config.offVariation, "OFF");

  for (const rule of config.rules) {
    if (!ruleMatches(rule, context, segments)) continue;
    const variation = rule.rollout ? rolloutVariation(flag.key, rule.rollout, context) : rule.variation!;
    return serve(variation, "RULE_MATCH", rule.id);
  }

  if (config.rollout) return serve(rolloutVariation(flag.key, config.rollout, context), "ROLLOUT");
  return serve(config.defaultVariation, "DEFAULT");
}
