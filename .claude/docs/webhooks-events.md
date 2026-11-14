# Webhooks and audit events

## Audit events

Every change to a flag, a flag config, environment protection, the organization,
a member, an invitation, or an API key writes an event row in the **same
`db.batch`** as the change, so the log can't miss a write or record one that
failed. The helpers are in `src/webhooks/events.ts`:

- `newEvent(c.var.auth, { projectId, type, flagId, environmentId, diff })` builds
  the row, with the organization and the actor (`actor_type`, `actor_id`,
  `actor_name`) taken from the request. `projectId` is null for org-wide events.
- `diffOf(before, after)` compares two **formatted** resources (the API's
  snake_case shapes, from `formatFlag` or `formatFlagConfig`) and returns only
  the fields that changed, ignoring `updated_at`. It returns `null` when nothing
  changed, and the handler then skips the write and the event.
- `publish(event)` runs after the batch commits and queues webhook deliveries.

| Change | Event type | Diff |
| --- | --- | --- |
| `POST .../flags` | `flag.created` | `before: null`, `after:` the whole flag |
| `PATCH .../flags/{flag}` | `flag.updated` | changed fields |
| `POST .../archive` | `flag.archived` | `archived`, `archived_at` |
| `POST .../unarchive` | `flag.updated` (the spec has no `flag.unarchived`) | `archived`, `archived_at` |
| `PUT .../environments/{env}` and `.../toggle` | `flag.config.updated`, with `environment_id` | changed config fields |

Org-wide events (`organization.updated`, `member.*`, `invitation.*`,
`api_key.*`) have no project. `environment.protection.updated` has one. Only
`flag.*` events go to webhooks; `publish()` drops the rest.

Archiving an archived flag, or a PATCH or PUT that changes nothing, records no event.
Project and environment create, rename, and delete aren't events.
`actor_key_id` is still set when an API key made the change, for older clients.

`GET /v1/audit-log` lists every event in the organization. It finds rows by
`sandbox_id`, and falls back to `project_id` for rows written before that column
existed.

`webhook.test` events are stored too, because a delivery points at an event,
but `GET /v1/projects/{project}/events` always filters them out.

## Webhook endpoints

`src/api/routes/webhooks.ts`. Each endpoint has a `whsec_` signing secret that's
stored in plain text (it's needed to sign, and the spec returns it on every read).
`src/webhooks/url.ts` requires HTTPS and rejects `localhost`, `.local`,
`.internal`, and private or loopback IP literals. It doesn't resolve DNS, so a
public name pointing at a private address isn't caught.

Deleting an endpoint deletes its deliveries. Deleting a project deletes its
endpoints, their deliveries, and its events.

## Deliveries

`src/webhooks/deliver.ts`.

- **Queueing:** `publish()` inserts one `pending` delivery per enabled endpoint
  that subscribes to the event type, due now, and then attempts them after the
  response with `runInBackground()` (`src/api/background.ts`, which wraps
  `waitUntil` from `@vercel/functions` so Vercel keeps the function alive).
- **An attempt** first claims the delivery with a conditional update (`status =
  pending AND next_attempt_at <= now`, pushing `next_attempt_at` out 30 seconds),
  so two instances can't send the same attempt. It POSTs the formatted event with
  a 10-second timeout and doesn't follow redirects. Only a 2xx counts as success.
  A network error or timeout leaves `response_code` null.
- **Headers:** `X-KonFeaturely-Signature: t={unix seconds},v1={hex HMAC-SHA256 of
  "{t}.{body}" with the secret}`, `X-KonFeaturely-Delivery` (stable across
  retries), `X-KonFeaturely-Event`, and `User-Agent: KonFeaturely-Webhooks/1.0`.
- **Retries:** after failed attempt 1, 2, 3, and 4, the next attempt is due in 1
  minute, 5 minutes, 30 minutes, and 2 hours (`RETRY_DELAYS_MS`). After attempt 5
  the delivery is `failed`. A manual retry sets it back to `pending`, due now,
  and keeps counting attempts; if that attempt fails, the delivery is `failed`
  again, because it's already past 5.
- **Disabled endpoints** get nothing: a pending delivery for one is marked
  `failed` when it comes due. Test events are the exception and are always sent.

### Why retries ride on API traffic

Vercel's Hobby plan only allows cron jobs once a day, which can't run a 1-minute
retry. Instead, after any authenticated request, `sweepDueDeliveries()` attempts
due deliveries in the background, at most every 30 seconds per instance. Retry
times are therefore approximate, and with no traffic at all a retry waits until
the next request. The spec says retry times are approximate. If the project
moves to a paid plan or gets an external scheduler, call
`processDueDeliveries()` from a cron route.

## Tests

- `setWebhookFetch()` replaces the outgoing `fetch`, so tests capture requests
  and choose the response.
- `flushBackground()` waits for background work. `tests/setup.ts` calls it before
  deleting the test database.
- To test retries without waiting, set `next_attempt_at` in the past and call
  `processDueDeliveries()`. `new Date()` ignores `vi.spyOn(Date, "now")`, so
  moving rows is more reliable than mocking the clock here.
