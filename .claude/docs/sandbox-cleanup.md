# Expired sandbox cleanup

How unclaimed sandboxes are deleted after their 7 days, and what to keep in step
when the schema changes. The code is `src/api/sandbox-cleanup.ts`.

## What counts as expired

A sandbox is a row in `sandboxes` with `claimed_at` null. It expires at
`expires_at` (7 days after `POST /v1/sandbox`). From that moment `authenticate`
rejects its keys with 401 `sandbox_expired`, and `claimSandbox()` refuses it.
Some time later, cleanup deletes it. Between those two moments the 401 is
`sandbox_expired`; after cleanup it's `invalid_api_key`, because the key is gone.

Claimed organizations are never deleted, whatever their `expires_at` says.
(`createOrganization()` sets `expires_at` to the creation time, because the
column is required, so the `claimed_at` check is what protects them.)

## When it runs

There is no cron. Vercel's Hobby plan only allows daily cron jobs and they need a
`CRON_SECRET` to lock down the route, so cleanup rides on API traffic the same way
webhook retries do (see [webhooks-events.md](webhooks-events.md)):

- After any authenticated `/v1/*` request, or a `POST /v1/sandbox`,
  `sweepExpiredSandboxes()` runs.
- It does nothing if the same server instance already ran it in the last hour
  (`CLEANUP_EVERY_MS`). Otherwise it calls `deleteExpiredSandboxes()` in the
  background with `runInBackground()`, so the response isn't held up.
- Each run deletes up to 25 sandboxes (`CLEANUP_BATCH`), oldest `expires_at`
  first. A backlog clears over the next few runs.

With no traffic at all, nothing is deleted until the next request. That's fine:
expired keys are already rejected, so leftover rows are only storage.

It's off under Vitest (`process.env.VITEST`), so tests that expire a sandbox on
purpose to check the 401 keep it. Tests call `deleteExpiredSandboxes()` directly
(`tests/sandbox-cleanup.test.ts`).

## What gets deleted

`deleteOrganization(id)` deletes, in one `db.batch`:

- flag configs, webhook deliveries, webhooks, events, flags, segments, and environments of
  the organization's projects, then the projects;
- API keys, invitations, members, and idempotency keys (scope `sbx:<id>`);
- the `sandboxes` row itself, only if it's still unclaimed and expired.

Unclaimed sandboxes can't have members or invitations, but they're deleted anyway
so the function is safe for any organization. Users are global and stay. Rate
limit rows aren't touched; they're keyed by API key ID and pruned within minutes.

Events are matched on `sandbox_id` or on the project, because events written
before Phase 2 have a null `sandbox_id`.

**When you add a table that belongs to an organization** (directly or through a
project, flag, or webhook), add it to `deleteOrganization()` and to `rowsFor()`
in the test, or its rows will be left behind.
