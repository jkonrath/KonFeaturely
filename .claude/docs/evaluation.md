# Evaluation

How KonFeaturely decides which variation a context gets. The code is
`src/eval/engine.ts` (pure logic) and `src/api/routes/evaluate.ts` (loads rows,
calls the engine). Tests: `tests/engine.test.ts` and `tests/evaluate.test.ts`.

## Order

`evaluate()` checks these in order and stops at the first that applies. The
`reason` in the response names the step.

1. **`FLAG_NOT_FOUND`**: the flag doesn't exist, is archived, or has no config
   for the environment. The response carries the caller's `default_value` (or
   `null`) and `variation: null`. This is a `200`, not an error, so client apps
   keep working. An unknown *project* or *environment* is still a `404`.
2. **`OFF`**: the config's `enabled` is false. Serves `off_variation`. Rules
   aren't checked, which is what makes the toggle a kill switch.
3. **`RULE_MATCH`**: rules run top to bottom and the first match wins. A rule
   serves either its `variation` or its own `rollout`. `rule_id` is set.
4. **`ROLLOUT`**: no rule matched and the config has a `rollout`.
5. **`DEFAULT`**: serves `default_variation`.

The public docs explain this order, so changing it is a breaking change to the
API. Update the spec's `Evaluation` tag and `EvaluationReason` descriptions if
you ever do.

## Rule matching (`ruleMatches`)

- The attribute named `key` means the context's `key`. Anything else comes from
  `context.attributes`.
- A rule matches when the comparison holds for any of its `values`. `not_in`
  matches when the attribute equals none of them.
- A list attribute (for example `groups: ["beta", "staff"]`) matches when any item
  does.
- A missing attribute never matches, even for `not_in`. That's deliberate: a
  context with no `country` shouldn't land in "everyone not in the US".
- `in` and `not_in` use strict equality, so `"30"` doesn't match `30`.
  `contains`, `starts_with`, and `ends_with` only compare strings. `lt`, `lte`,
  `gt`, and `gte` only compare numbers. Mismatched types don't match; they don't
  error.

## Segments (`segmentContains`)

- A rule with `in_segment` or `not_in_segment` has no attribute; its `values`
  are segment keys. `in_segment` matches if the context is in any of them,
  `not_in_segment` if it's in none.
- A context is in a segment if its key is in `included` (this wins over
  `excluded`); otherwise, if its key isn't in `excluded` and the conditions
  match: every one for `match: all`, at least one for `any`. A segment with no
  conditions holds only its included keys.
- Conditions are matched exactly like attribute rules (`conditionMatches`).
- The engine gets the project's segments as a map by key. A key that isn't in
  the map is an empty segment. The API refuses rules that name unknown segments
  and deletes of segments that rules use, so that only happens if data is
  edited by hand.
- `routes/evaluate.ts` loads segments only when a config it evaluates has a
  segment rule, so flags without segment rules cost no extra query.

## Bucketing (`bucket`, `rolloutVariation`)

- The bucket is the first 32 bits of SHA-256 of `{flag key}.{value}`, divided by
  2^32 and multiplied by 100, giving a number from 0 up to (not including) 100.
- `value` is the `bucket_by` attribute (default `key`). If the context doesn't
  have that attribute, the context key is used. A list value is joined with commas.
- Variations take buckets in the order the `weights` list them. With weights
  `on: 10, off: 90`, buckets 0 to 9.99... get `on`.
- Because the hash includes the flag key, one user can be in the 10% for one flag
  and not another. Because it doesn't include the environment, a user lands in the
  same bucket in staging and production, so rollouts behave the same in both.
- Raising a percentage only adds users. Someone already in the 10% stays in when
  it goes to 20%, as long as the variation order doesn't change. The gradual
  rollout guide relies on this.

The spec documents the algorithm in the `Rollout` schema. If you change it,
every existing rollout reshuffles, so treat it as a breaking change.

## Batch evaluation

`POST /v1/evaluate/batch` loads every non-archived flag in the project with its
config for the environment in one query. With no `flags` list, results are
sorted by flag key. With a list, results follow the list's order, and unknown
keys come back as `FLAG_NOT_FOUND`.
