import type { FlagType, FlagValue, Rollout, Rule, Variation } from "@/db/schema";
import { ApiError } from "./errors";
import { newId } from "./ids";

// The checks that make a request a 422: well formed, but not consistent.

const DEFAULT_BOOLEAN_VARIATIONS: Variation[] = [
  { key: "on", name: "On", value: true },
  { key: "off", name: "Off", value: false },
];

function matchesType(type: FlagType, value: FlagValue): boolean {
  switch (type) {
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number";
    case "json":
      return typeof value === "object" && value !== null;
  }
}

/** Fills in boolean defaults and checks values and keys against the flag type. */
export function checkVariations(type: FlagType, input: Variation[] | undefined): Variation[] {
  if (!input) {
    if (type === "boolean") return DEFAULT_BOOLEAN_VARIATIONS;
    throw new ApiError("validation_error", "invalid_variations", `A ${type} flag needs at least two variations.`, "variations");
  }
  const seen = new Set<string>();
  input.forEach((v, i) => {
    if (seen.has(v.key)) {
      throw new ApiError("validation_error", "invalid_variations", `Variation key "${v.key}" appears more than once.`, `variations[${i}].key`);
    }
    seen.add(v.key);
    if (!matchesType(type, v.value)) {
      const expected = type === "json" ? "a JSON object or array" : `a ${type}`;
      throw new ApiError("validation_error", "invalid_variations", `Variation "${v.key}" must have ${expected} value, because the flag type is ${type}.`, `variations[${i}].value`);
    }
  });
  return input.map((v) => ({ key: v.key, name: v.name ?? null, value: v.value }));
}

function checkVariationKey(keys: Set<string>, key: string, param: string) {
  if (!keys.has(key)) {
    throw new ApiError("validation_error", "unknown_variation", `"${key}" is not a variation of this flag. Use one of: ${[...keys].join(", ")}.`, param);
  }
}

function checkRollout(keys: Set<string>, rollout: Rollout, param: string) {
  rollout.weights.forEach((w, i) => checkVariationKey(keys, w.variation, `${param}.weights[${i}].variation`));
  const total = rollout.weights.reduce((sum, w) => sum + w.weight, 0);
  if (total !== 100) {
    throw new ApiError("validation_error", "invalid_rollout_weights", `Rollout weights add up to ${total}. They must add up to 100.`, `${param}.weights`);
  }
}

type RuleInput = Omit<Rule, "id" | "description" | "attribute" | "variation" | "rollout"> & {
  attribute?: string | null;
  id?: string;
  description?: string | null;
  variation?: string | null;
  rollout?: Rollout | null;
};

export const isSegmentOperator = (operator: Rule["operator"]) => operator === "in_segment" || operator === "not_in_segment";

/**
 * Checks a whole flag config against the flag's variations and the project's
 * segment keys, and assigns rule IDs.
 */
export function checkConfig(
  variations: Variation[],
  input: { default_variation: string; off_variation: string; rules?: RuleInput[]; rollout?: Rollout | null },
  segmentKeys: ReadonlySet<string> = new Set(),
) {
  const keys = new Set(variations.map((v) => v.key));
  checkVariationKey(keys, input.default_variation, "default_variation");
  checkVariationKey(keys, input.off_variation, "off_variation");

  const rules: Rule[] = (input.rules ?? []).map((r, i) => {
    const hasVariation = r.variation != null;
    const hasRollout = r.rollout != null;
    if (hasVariation === hasRollout) {
      throw new ApiError("validation_error", "invalid_rule", "Each rule needs exactly one of variation or rollout.", `rules[${i}]`);
    }
    if (isSegmentOperator(r.operator)) {
      if (r.attribute != null) {
        throw new ApiError("validation_error", "invalid_rule", `A rule with operator ${r.operator} checks segments, so it doesn't take an attribute.`, `rules[${i}].attribute`);
      }
      r.values.forEach((v, j) => {
        if (typeof v !== "string" || !segmentKeys.has(v)) {
          throw new ApiError("validation_error", "unknown_segment", `No segment with key "${v}" in this project.`, `rules[${i}].values[${j}]`);
        }
      });
    } else if (r.attribute == null) {
      throw new ApiError("validation_error", "invalid_rule", `A rule with operator ${r.operator} needs an attribute to check.`, `rules[${i}].attribute`);
    }
    if (hasVariation) checkVariationKey(keys, r.variation!, `rules[${i}].variation`);
    if (hasRollout) checkRollout(keys, r.rollout!, `rules[${i}].rollout`);
    return {
      id: r.id ?? newId("rule"),
      description: r.description ?? null,
      attribute: r.attribute ?? null,
      operator: r.operator,
      values: r.values,
      variation: r.variation ?? null,
      rollout: r.rollout ?? null,
    };
  });

  const ids = new Set<string>();
  rules.forEach((r, i) => {
    if (ids.has(r.id)) throw new ApiError("validation_error", "invalid_rule", `Rule ID "${r.id}" appears more than once.`, `rules[${i}].id`);
    ids.add(r.id);
  });

  if (input.rollout) checkRollout(keys, input.rollout, "rollout");
  return { rules, rollout: input.rollout ?? null };
}

/** Every variation key a config refers to. */
export function variationsUsedBy(config: { defaultVariation: string; offVariation: string; rules: Rule[]; rollout: Rollout | null }) {
  const used = new Set([config.defaultVariation, config.offVariation]);
  const addRollout = (r: Rollout | null) => r?.weights.forEach((w) => used.add(w.variation));
  for (const rule of config.rules) {
    if (rule.variation) used.add(rule.variation);
    addRollout(rule.rollout);
  }
  addRollout(config.rollout);
  return used;
}

/** The segment keys a config's rules name. */
export function segmentsUsedBy(config: { rules: Rule[] }) {
  const used = new Set<string>();
  for (const rule of config.rules) if (isSegmentOperator(rule.operator)) rule.values.forEach((v) => used.add(String(v)));
  return used;
}

/** The config a flag starts with in a new environment: off, first variation as default, last as off. */
export function initialConfig(flagId: string, environmentId: string, variations: Variation[], now: Date) {
  return {
    flagId,
    environmentId,
    enabled: false,
    defaultVariation: variations[0].key,
    offVariation: variations[variations.length - 1].key,
    rules: [] as Rule[],
    rollout: null,
    updatedAt: now,
  };
}
