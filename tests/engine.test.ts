import { describe, expect, it } from "vitest";
import type { Rule } from "@/db/schema";
import { bucket, evaluate, rolloutVariation, ruleMatches, segmentContains, type EvaluableConfig, type EvaluableSegment } from "@/eval/engine";

const flag = {
  key: "new-checkout",
  archived: false,
  variations: [
    { key: "on", value: true },
    { key: "off", value: false },
  ],
};

const rule = (over: Partial<Rule>): Rule => ({
  id: "rule_1",
  description: null,
  attribute: "email",
  operator: "ends_with",
  values: ["@konfeaturely.dev"],
  variation: "on",
  rollout: null,
  ...over,
});

const config = (over: Partial<EvaluableConfig> = {}): EvaluableConfig => ({
  enabled: true,
  defaultVariation: "off",
  offVariation: "off",
  rules: [],
  rollout: null,
  ...over,
});

describe("bucketing", () => {
  it("is deterministic", () => {
    expect(bucket("new-checkout", "user-1234")).toBe(bucket("new-checkout", "user-1234"));
  });

  it("gives different flags different buckets for the same user", () => {
    expect(bucket("new-checkout", "user-1234")).not.toBe(bucket("dark-mode", "user-1234"));
  });

  it("stays in [0, 100)", () => {
    for (let i = 0; i < 1000; i++) {
      const b = bucket("f", `user-${i}`);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(100);
    }
  });

  it("splits traffic close to the weights", () => {
    const rollout = { bucket_by: "key", weights: [{ variation: "on", weight: 10 }, { variation: "off", weight: 90 }] };
    let on = 0;
    const n = 20_000;
    for (let i = 0; i < n; i++) if (rolloutVariation("new-checkout", rollout, { key: `user-${i}` }) === "on") on++;
    expect(on / n).toBeGreaterThan(0.09);
    expect(on / n).toBeLessThan(0.11);
  });

  it("buckets by another attribute when asked, and falls back to the key", () => {
    const rollout = { bucket_by: "org", weights: [{ variation: "on", weight: 50 }, { variation: "off", weight: 50 }] };
    const a = rolloutVariation("f", rollout, { key: "u1", attributes: { org: "acme" } });
    const b = rolloutVariation("f", rollout, { key: "u2", attributes: { org: "acme" } });
    expect(a).toBe(b);
    expect(rolloutVariation("f", rollout, { key: "u1" })).toBe(rolloutVariation("f", { ...rollout, bucket_by: "key" }, { key: "u1" }));
  });

  it("never picks a 0% variation", () => {
    const rollout = { bucket_by: "key", weights: [{ variation: "on", weight: 0 }, { variation: "off", weight: 100 }] };
    for (let i = 0; i < 1000; i++) expect(rolloutVariation("f", rollout, { key: `u${i}` })).toBe("off");
  });
});

describe("rules", () => {
  const ctx = { key: "u1", attributes: { email: "ada@konfeaturely.dev", country: "GB", age: 30, groups: ["beta", "staff"], pro: true } };

  it.each([
    ["in", "country", ["US", "GB"], true],
    ["in", "country", ["US"], false],
    ["not_in", "country", ["US"], true],
    ["not_in", "country", ["GB"], false],
    ["contains", "email", ["@konfeaturely"], true],
    ["starts_with", "email", ["ada"], true],
    ["ends_with", "email", ["@example.com"], false],
    ["lt", "age", [31], true],
    ["lte", "age", [30], true],
    ["gt", "age", [30], false],
    ["gte", "age", [30], true],
    ["in", "groups", ["beta"], true],
    ["in", "pro", [true], true],
    ["in", "key", ["u1"], true],
    ["lt", "country", [5], false],
  ] as const)("%s on %s %j -> %s", (operator, attribute, values, expected) => {
    expect(ruleMatches({ operator, attribute, values: [...values] }, ctx)).toBe(expected);
  });

  it("never matches a missing attribute, even with not_in", () => {
    expect(ruleMatches({ operator: "not_in", attribute: "plan", values: ["free"] }, ctx)).toBe(false);
  });
});

describe("evaluation order", () => {
  const staff = { key: "u1", attributes: { email: "ada@konfeaturely.dev" } };
  const other = { key: "u2", attributes: { email: "bob@example.com" } };

  it("returns FLAG_NOT_FOUND with the default value", () => {
    expect(evaluate("nope", null, null, other, "fallback")).toEqual({ flag: "nope", value: "fallback", variation: null, reason: "FLAG_NOT_FOUND", rule_id: null });
    expect(evaluate("new-checkout", { ...flag, archived: true }, config(), other).reason).toBe("FLAG_NOT_FOUND");
  });

  it("returns OFF before checking rules", () => {
    expect(evaluate("new-checkout", flag, config({ enabled: false, rules: [rule({})] }), staff)).toMatchObject({ reason: "OFF", variation: "off", value: false });
  });

  it("uses the first matching rule", () => {
    const rules = [rule({ id: "rule_a", values: ["@nope.dev"] }), rule({ id: "rule_b" }), rule({ id: "rule_c", variation: "off" })];
    expect(evaluate("new-checkout", flag, config({ rules }), staff)).toMatchObject({ reason: "RULE_MATCH", rule_id: "rule_b", value: true });
  });

  it("uses a rule's own rollout", () => {
    const r = rule({ variation: null, rollout: { bucket_by: "key", weights: [{ variation: "on", weight: 100 }] } });
    expect(evaluate("new-checkout", flag, config({ rules: [r] }), staff)).toMatchObject({ reason: "RULE_MATCH", variation: "on" });
  });

  it("falls through to the rollout, then the default", () => {
    const rollout = { bucket_by: "key", weights: [{ variation: "on", weight: 100 }] };
    expect(evaluate("new-checkout", flag, config({ rules: [rule({})], rollout }), other)).toMatchObject({ reason: "ROLLOUT", variation: "on" });
    expect(evaluate("new-checkout", flag, config({ rules: [rule({})] }), other)).toMatchObject({ reason: "DEFAULT", variation: "off" });
  });
});

describe("segments", () => {
  const segment = (s: Partial<EvaluableSegment>): EvaluableSegment => ({ included: [], excluded: [], match: "all", conditions: [], ...s });
  const pro = { attribute: "plan", operator: "in" as const, values: ["pro"] };
  const eu = { attribute: "country", operator: "in" as const, values: ["DE", "FR"] };

  it("includes listed keys, even when they're also excluded", () => {
    const s = segment({ included: ["u1"], excluded: ["u1", "u2"], conditions: [pro] });
    expect(segmentContains(s, { key: "u1" })).toBe(true);
    expect(segmentContains(s, { key: "u2", attributes: { plan: "pro" } })).toBe(false);
  });

  it("holds only included keys when it has no conditions", () => {
    expect(segmentContains(segment({ included: ["u1"] }), { key: "u2" })).toBe(false);
  });

  it("matches all or any conditions", () => {
    const ctx = { key: "u", attributes: { plan: "pro", country: "US" } };
    expect(segmentContains(segment({ conditions: [pro, eu] }), ctx)).toBe(false);
    expect(segmentContains(segment({ match: "any", conditions: [pro, eu] }), ctx)).toBe(true);
  });

  it("checks segment rules, treating a missing segment as empty", () => {
    const segments = new Map([["pros", segment({ conditions: [pro] })]]);
    const ctx = { key: "u", attributes: { plan: "pro" } };
    expect(ruleMatches({ attribute: null, operator: "in_segment", values: ["missing", "pros"] }, ctx, segments)).toBe(true);
    expect(ruleMatches({ attribute: null, operator: "not_in_segment", values: ["pros"] }, ctx, segments)).toBe(false);
    expect(ruleMatches({ attribute: null, operator: "in_segment", values: ["missing"] }, ctx, segments)).toBe(false);
    expect(ruleMatches({ attribute: null, operator: "not_in_segment", values: ["missing"] }, ctx, segments)).toBe(true);
  });
});
