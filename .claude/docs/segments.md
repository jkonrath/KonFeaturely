# Segments

A segment is a named group of contexts in a project, such as "Beta testers", that
any flag rule can target with `in_segment` or `not_in_segment`. This doc records
the design decisions and the order the work lands in. The spec
(`openapi/konfeaturely.yaml`, the Segments tag) is the contract.

## Order of work

Each step is its own PR, and Jon reviews each one before the next starts.

1. **Spec** (done, PR #22): the segment endpoints and schemas, the two rule operators,
   `segment.*` events, and the `unknown_segment` and `segment_in_use` errors.
2. **API and engine** (done): the `segments` table (migration 0006),
   `src/api/routes/segments.ts`, segment checks in `src/api/flag-rules.ts`,
   membership in `src/eval/engine.ts` (see [evaluation.md](evaluation.md)),
   `segment.*` events, the `segments.write` permission, and cleanup in project
   delete and `deleteOrganization()`. The SDKs evaluate through the API, so they
   needed no change. The flag editor already offers the two segment operators,
   with segment keys typed as values, so it doesn't break on segment rules.
3. **Dashboard** (done): a Segments page per project (list, create, edit,
   delete, and where each segment is used), a segment picker in the flag
   editor's rules, and two new screenshots. See [dashboard.md](dashboard.md).
4. **Seed** (done): every new sandbox or organization gets a `beta-testers`
   segment (two included keys, plus `plan` is `beta`), and `new-checkout`'s
   second rule targets it in staging and production. The screenshot script makes
   its own `early-access` segment so it doesn't clash.

## Design decisions

- **Per project, the same in every environment.** "Beta testers" means the same
  people in staging and production, so you define it once. Some products keep
  segments per environment; we chose the simpler model.
- **Membership:** a context is in a segment if its key is in `included`;
  otherwise, if its key isn't in `excluded` and the `conditions` match (`match:
  all` or `any`). No conditions means only `included` keys. Conditions use the
  same operators and matching as flag rules, minus the segment operators, so
  segments can't contain segments.
- **Rules:** segment rules leave `attribute` out (`null` in responses) and list
  segment keys in `values`. Evaluation order and reasons don't change: a segment
  rule that matches is a `RULE_MATCH`.
- **Roles:** editors and up can create, change, and delete segments, like flags.
- **Protection:** a segment change can change results in every environment that
  uses it. So `PATCH` checks every protected environment where a rule uses the
  segment, and fails with `environment_protected` unless the caller's role is
  allowed in all of them. Creating can't affect anything, and deleting is only
  allowed when nothing uses the segment (`segment_in_use`, 409).
- **Limits:** 1,000 keys each in `included` and `excluded`, 20 conditions, 100
  values per condition.
- **Where checks live:** `checkConfig()` takes the project's segment keys
  (`segmentKeys()` in `resolve.ts`) and returns `unknown_segment` or
  `invalid_rule`. `configsUsing()` in `routes/segments.ts` finds the configs whose
  rules name a segment, for the protection check on `PATCH` and the
  `segment_in_use` check on `DELETE`. It filters in JavaScript, which is fine at
  this scale.
- **Webhooks** still deliver only `flag.*` events. Segment events appear in the
  project events list and the audit log.
