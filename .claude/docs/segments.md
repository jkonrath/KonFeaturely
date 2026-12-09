# Segments

A segment is a named group of contexts in a project, such as "Beta testers", that
any flag rule can target with `in_segment` or `not_in_segment`. This doc records
the design decisions and the order the work lands in. The spec
(`openapi/konfeaturely.yaml`, the Segments tag) is the contract.

## Order of work

Each step is its own PR, and Jon reviews each one before the next starts.

1. **Spec** (this PR): the segment endpoints and schemas, the two rule operators,
   `segment.*` events, and the `unknown_segment` and `segment_in_use` errors.
2. **API and engine**: a `segments` table and migration, the routes, segment
   checks in `src/api/flag-rules.ts`, membership in `src/eval/engine.ts`, events,
   permissions, cleanup in `deleteOrganization()` and project delete, contract
   tests, and an SDK check (the SDKs evaluate through the API, so they should need
   no change).
3. **Dashboard**: a Segments page per project, and picking a segment in the flag
   editor's rules.
4. **Seed and screenshots**: add a demo segment that a seeded rule uses, and
   capture the new pages.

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
- **Webhooks** still deliver only `flag.*` events. Segment events appear in the
  project events list and the audit log.
