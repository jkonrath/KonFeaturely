# Rate limits and idempotency keys

Both are Hono middleware that run on every `/v1/*` request after `authenticate`
(`src/api/app.ts`): `rateLimit` (`src/api/rate-limit.ts`), then `idempotency`
(`src/api/idempotency.ts`). Both keep their state in the database, because
Vercel runs many short-lived serverless instances that share nothing in memory.

## Rate limits

- **Limit:** 60 requests per fixed one-minute window (`RATE_LIMIT_PER_MINUTE`).
  The window is the wall-clock minute, so `X-RateLimit-Reset` is always the start
  of the next minute, in Unix seconds.
- **What's counted:** authenticated requests count against their API key
  (`key:<key id>`), so a sandbox's server and client keys have separate limits.
  `POST /v1/sandbox` has no key, so it counts against the caller's IP
  (`ip:<address>`, from `X-Forwarded-For`). `GET /v1/health` isn't counted.
  A request that fails authentication isn't counted either, and neither are the
  dashboard's in-process calls (`actor.type === "user"`): one page load can make
  dozens of them, and they need a signed-in session anyway.
- **Sandbox creation caps:** `POST /v1/sandbox` also calls
  `limitSandboxCreation()` before it writes anything: 10 new sandboxes per IP
  per hour (`sandbox-ip:<address>`), then a site-wide count (`sandbox-site`)
  against `SANDBOX_HOURLY_LIMIT` (default 100; `0` turns creation off). These
  use hourly windows in the same table. The site-wide count only goes up when
  the per-IP check passes, so one caller can't burn everyone's allowance by
  retrying. Each sandbox writes about 25 rows, so these caps are what keep a
  script from filling Turso's monthly write quota. The trade-off: someone with
  many IP addresses can use up the hour's allowance and make other people wait.
  Like the per-minute limit, requests without an IP (tests) aren't counted.
- **Storage:** the `rate_limits` table, one row per bucket per window. Each
  request does a single upsert (`INSERT ... ON CONFLICT DO UPDATE SET count =
  count + 1 RETURNING count`), so concurrent requests can't lose counts.
  About 1 in 100 requests deletes rows more than an hour old (not just older
  minutes, because the sandbox caps count by the hour).
- **Headers:** `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and
  `X-RateLimit-Reset` go on every counted response, errors included. A 429 also
  gets `Retry-After` (seconds until the window resets, at least 1).
- **Tests:** in-process requests have no IP address, so tests that create many
  sandboxes aren't limited. To test the IP limit, send `X-Forwarded-For`. Freeze
  the clock with `vi.spyOn(Date, "now")` so a test can't cross a window boundary.

## Idempotency keys

- **Where:** every `POST` except `/v1/evaluate` and `/v1/evaluate/batch`
  (evaluation has no side effects, and the spec doesn't offer the header there).
  `PATCH`, `PUT`, and `DELETE` don't take the header.
- **Scope:** keys are per sandbox (`sbx:<sandbox id>`), so any key in the sandbox
  replays the same response. For `POST /v1/sandbox` the scope is the caller's IP.
- **Fingerprint:** a SHA-256 of the method, path with query string, and raw body.
  The same key with a different fingerprint is a `422 idempotency_key_mismatch`.
- **Flow:**
  1. A key longer than 255 characters (or empty) is a `400 invalid_parameter`.
  2. If a row for the key exists and is less than 24 hours old: mismatch → 422;
     still `in_progress` → `409 idempotency_key_in_use`; `done` → return the saved
     status and body with `Idempotent-Replayed: true`. The handler doesn't run.
  3. Otherwise claim the key by inserting an `in_progress` row (replacing an
     expired one). If the insert hits the primary key, another request got there
     first → 409.
  4. Run the handler. Save any response below 500, errors included, the same way
     Stripe does. On a 500 or a thrown error, delete the row so the client can
     retry with the same key.
- **Storage:** the `idempotency_keys` table. Rows older than 24 hours are ignored,
  and about 1 in 100 requests deletes them.
- Replays still count against the rate limit and get a new `X-Request-Id`.

## Decisions

- Fixed windows instead of a sliding window or token bucket: one upsert per
  request, and the headers are easy to explain in docs. The cost is that a client
  can send up to 120 requests across a window boundary.
- No Redis or KV store: Turso is already there, and the extra write per request
  is small for a demo API.
