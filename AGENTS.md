# AGENTS.md

A guide for AI coding agents (and humans) working in this repo. It covers what the
project is, how it's built, and the rules for changing it. `CLAUDE.md` points here,
so Claude Code reads this file too.

## Keep the docs current (required)

If you change how the project works, update the docs in the same PR. That means:

- Edit this file when you change the architecture, data model, stack, scripts,
  environment variables, migrations, testing, or conventions described here.
- For anything too detailed for this file (how a subsystem works, a design decision
  and why, a gotcha you hit), add or update a Markdown file under `.claude/docs/`
  and link it from the [Further docs](#further-docs) section below.
- When you finish an in-flight item listed under [Status](#status), move it into
  the main sections and remove it from the list.

A PR that changes behavior without touching the docs is incomplete. If nothing here
needed to change, say so in the PR description.

## What KonFeaturely is

A small demo feature-flag API, built spec-first to showcase API documentation.
Teams create flags per project and environment, set targeting rules and percentage
rollouts, and evaluate flags for a user or any other context. Anyone can create a
throwaway sandbox with `POST /v1/sandbox` and get API keys back, with no sign-up.

There are two repos:

- **This repo** is the product: the API, its database, and the OpenAPI spec.
- **A separate docs repo** (not created yet) imports the spec from
  `https://konfeaturely.vercel.app/openapi.yaml` and builds the Fern docs site,
  SDKs, and Postman collection. Keep Fern-specific
  config (such as `x-fern-*` extensions) out of this repo.

## Stack

| Piece | What we use |
| --- | --- |
| Runtime and hosting | Next.js 16 (App Router) on Vercel, Node 22 |
| HTTP framework | Hono, via `@hono/zod-openapi` (Zod 4 for request validation) |
| Database | Turso (hosted libSQL/SQLite) in production; a local SQLite file in development and tests |
| ORM and migrations | Drizzle ORM and drizzle-kit |
| API contract | OpenAPI 3.1, `openapi/konfeaturely.yaml`, linted with Redocly CLI |
| Tests | Vitest 3 (pinned to 3.x; npm 10 crashes on Vitest 4's peer deps), Ajv for contract checks |
| Screenshots | Playwright (Chromium), in `scripts/screenshots.mjs` |
| Sign-in | Better Auth 1.7 (email links and GitHub), with its Drizzle adapter on our tables |
| Email | Resend's HTTP API, called with `fetch` (no SDK) |
| Dashboard UI | React server components and server actions, Tailwind CSS 4 (via `@tailwindcss/postcss`), and our own small components in `app/app/_ui/` (shadcn/ui style, no Radix) |
| SDKs | Hand-written TypeScript (`sdks/typescript`, no dependencies) and Python 3.9+ (`sdks/python`, standard library only) |
| CI | GitHub Actions, `.github/workflows/ci.yml` |

## Repository layout

| Path | What's there |
| --- | --- |
| `LICENSE` | The MIT License (copyright 2026 Jon Konrath). Copies sit in `sdks/typescript/` and `sdks/python/` so each published package ships one; keep all three identical. |
| `openapi/konfeaturely.yaml` | The spec. It's the source of truth for every endpoint, schema, and error code. Each deploy serves it at `/openapi.yaml` (copied to the gitignored `public/openapi.yaml` by `npm run spec:copy`). |
| `app/v1/[[...route]]/route.ts` | The only Next.js route that matters: it hands every `/v1/*` request to the Hono app. |
| `app/layout.tsx`, `app/globals.css` | The root layout and Tailwind. |
| `app/(site)/` | The public pages in one narrow column: the landing page, sign-in, first-run setup (claim a sandbox or create an organization), and accepting an invitation (`invite/[token]/`). The `(site)` folder doesn't appear in URLs. |
| `app/api/auth/[...all]/route.ts` | Hands `/api/auth/*` to Better Auth (sign-in links, the GitHub callback, sessions). Not part of the public API or the spec. |
| `app/app/` | The dashboard. `/app/{org}/projects/{project}/flags` and so on; see [.claude/docs/dashboard.md](.claude/docs/dashboard.md). `actions.ts` holds every server action, `_ui/` the components. |
| `src/dashboard/api.ts` | `callApi()`: the dashboard's in-process calls to the API as the signed-in member. |
| `src/dashboard/context.ts` | `requireMember(orgId)`: the signed-in member, their organization, and the API auth to act as them. |
| `src/dashboard/types.ts` | The API's response shapes, as the dashboard reads them. |
| `src/auth/auth.ts` | `getAuth()`, the Better Auth instance. |
| `src/auth/config.ts` | Sign-in settings read from the environment, each with a safe fallback. |
| `src/auth/session.ts` | `currentUser()`, `requireUser()`, and `signOut()` for server components and actions. `currentUser()` also applies the `ALLOWED_GITHUB_IDS` sign-in limit. |
| `src/auth/accounts.ts` | `claimSandbox()`, `createOrganization()`, `acceptInvitation()`, `listMemberships()`. No HTTP code. |
| `src/api/app.ts` | Builds the Hono app: request IDs, auth middleware, route registration, 400/404/500 handling. |
| `src/api/routes/` | One file per resource. Each exports a `register*` function that adds its routes. |
| `src/api/auth.ts` | API key auth middleware, key generation, and `authorize()` / `authorizeConfigChange()`, which turn a failed permission check into a 403. |
| `src/auth/permissions.ts` | The permissions module: roles, actions, `can(role, action)`, and the protected-environment check. Shared by the API and the dashboard. |
| `src/email/send.ts` | `sendEmail()` through Resend. Logs the email instead when `RESEND_API_KEY` is unset, and collects it in `outbox` under Vitest. |
| `src/email/invitations.ts` | The invitation and sign-in emails. |
| `src/api/errors.ts` | `ApiError` and the error response shape. Error types and codes mirror the spec's enums. |
| `src/api/schemas.ts` | Zod versions of the spec's request schemas. |
| `src/api/format.ts` | Turns database rows into the spec's response shapes (snake_case, ISO 8601 times). |
| `src/api/resolve.ts` | Looks up projects, environments, flags, and segments by ID or key, and loads a project's segments. |
| `src/api/pagination.ts` | Cursor pagination helper. |
| `src/api/flag-rules.ts` | Validation for variations, targeting rules, and rollouts (the 422 checks). |
| `src/api/rate-limit.ts` | Rate limit middleware: 60 requests per minute per key, `X-RateLimit-*` headers. Also `limitSandboxCreation()`, the hourly sandbox caps. |
| `src/api/idempotency.ts` | Idempotency-Key middleware: saves and replays POST responses for 24 hours. |
| `src/api/cors.ts` | `browserCors` and `BROWSER_PATHS`: CORS for the evaluate endpoints and the health check, so web pages can use a client key. |
| `src/api/empty-body.ts` | `allowEmptyJsonBody`: lets a route with an optional JSON body accept an empty body sent with a JSON content type. |
| `src/api/sandbox-cleanup.ts` | `deleteExpiredSandboxes()` and `sweepExpiredSandboxes()`, which delete expired, unclaimed sandboxes and all their data, at most hourly off API traffic. |
| `src/api/client-ip.ts` | Reads the caller's IP from `X-Forwarded-For`. |
| `src/api/background.ts` | `runInBackground()` (work after the response, via Vercel's `waitUntil`) and `flushBackground()` for tests. |
| `src/webhooks/events.ts` | Audit events: `newEvent`, `diffOf`, and `publish`, which queues webhook deliveries. |
| `src/webhooks/deliver.ts` | Webhook signing, delivery attempts, the retry schedule, and the retry sweep. |
| `src/webhooks/url.ts` | Checks that a webhook URL is public HTTPS. |
| `src/api/seed.ts` | The demo project, environments, segment, and flags every new sandbox starts with. |
| `src/eval/engine.ts` | The evaluation engine: rule matching, bucketing, and evaluation order. No HTTP or database code. |
| `src/api/ids.ts`, `time.ts` | Prefixed IDs, SHA-256 hashing, ISO timestamps. |
| `src/db/schema.ts` | The Drizzle schema. |
| `src/db/client.ts` | `getDb()`, the lazily created database client. |
| `drizzle/` | Generated SQL migrations plus drizzle-kit's snapshots and journal. Don't hand-edit the snapshots. |
| `sdks/typescript/` | The TypeScript SDK (`konfeaturely` on npm, unpublished): `src/index.ts`. See [.claude/docs/sdks.md](.claude/docs/sdks.md). |
| `sdks/python/` | The Python SDK (`konfeaturely` on PyPI, unpublished): `src/konfeaturely/client.py` and its `tests/`. |
| `tests/` | Vitest tests and the contract checker. `sdk-typescript.test.ts` and `sdk-python.test.ts` run both SDKs against the API. |
| `tests/live/` | The live contract suite, run against a deployed URL (`npm run test:live`). |
| `.github/workflows/live-contract.yml` | Runs the live suite after every production deploy. |
| `scripts/screenshots.mjs` | Captures every dashboard page with demo data (`npm run screenshots`). Output goes to the gitignored `screenshots/`. |
| `.github/workflows/screenshots.yml` | Runs the screenshot script by hand from the Actions tab and attaches the PNGs to the run. |
| `.claude/docs/` | Deeper notes for agents. See [Further docs](#further-docs). |

## Architecture

### Request flow

1. Vercel routes `/v1/*` to `app/v1/[[...route]]/route.ts`, which passes the
   request to the Hono app from `src/api/app.ts`.
2. Middleware gives every request an ID (`req_...`), returned in `X-Request-Id`
   and in every error body. On `POST /v1/evaluate`, `POST /v1/evaluate/batch`, and
   `GET /v1/health`, `browserCors` (`src/api/cors.ts`) then adds CORS headers for
   every origin and answers preflight `OPTIONS` requests before auth. No other
   endpoint allows CORS, because they need a server key.
3. `authenticate` (`src/api/auth.ts`) checks the `Authorization: Bearer <key>`
   header, except on the public routes `GET /v1/health` and `POST /v1/sandbox`.
   It hashes the key, looks it up, rejects revoked keys and expired (unclaimed)
   sandboxes, and limits client keys to the evaluate endpoints. It then sets
   `c.var.auth` to `{ sandboxId, keyId, keyType, role, actor }`.
4. `rateLimit` (`src/api/rate-limit.ts`) counts the request against its key (or
   the caller's IP for `POST /v1/sandbox`), sets the `X-RateLimit-*` headers, and
   returns a 429 over 60 requests per minute. Sandbox creation also has hourly
   caps (10 per IP, `SANDBOX_HOURLY_LIMIT` for the site). Then `idempotency`
   (`src/api/idempotency.ts`) replays a saved response if a `POST` repeats an
   `Idempotency-Key`. See
   [.claude/docs/rate-limits-idempotency.md](.claude/docs/rate-limits-idempotency.md).
5. The route handler checks the key's role with `authorize(c, action)` (see
   [Roles and permissions](#roles-and-permissions)), validates input with its Zod schema, reads or writes the
   database, and returns the row through a `format*` function. Changes also write
   an audit event, and flag changes queue webhook deliveries, which are sent
   after the response. After any authenticated request, due webhook retries are
   attempted in the background, and at most once an hour each instance deletes
   expired sandboxes. See
   [.claude/docs/webhooks-events.md](.claude/docs/webhooks-events.md) and
   [.claude/docs/sandbox-cleanup.md](.claude/docs/sandbox-cleanup.md).
6. Errors: throw `ApiError(type, code, message, param)` from anywhere. The
   app's `onError` turns it into the spec's error body, and the status code comes
   from the error type (400, 401, 403, 404, 409, 422, 429, 500). Zod failures
   become a 400 with `missing_parameter` or `invalid_parameter`. Anything else is
   logged with the request ID and returned as a 500 `internal_error`.

### The dashboard

The dashboard (`app/app/`) never touches the database for flags, environments, or
anything else the API covers. Pages and server actions call the API in process
with `callApi()` from `src/dashboard/api.ts`, acting as the signed-in member: the
member's auth goes in Hono's `env` (`dashboardAuth`), and `authenticate` uses it
instead of an API key. Network requests can't set `env`, because the Next.js
route passes none. So the dashboard gets the API's validation, role checks,
environment protection, audit events (with a `user` actor), and webhooks, and
can't do anything the API wouldn't allow. Dashboard calls skip rate limits.
Every page and server action starts with `requireMember(orgId)`, which returns a
404 to non-members. See [.claude/docs/dashboard.md](.claude/docs/dashboard.md).

### Multi-tenancy

Every organization is an isolated tenant. A sandbox is an organization nobody
has claimed yet; in the database both are rows of the `sandboxes` table, and
`c.var.auth.sandboxId` is the organization's ID. Every query must be scoped to
`c.var.auth.sandboxId`, directly (projects, API keys) or through a parent you
already resolved inside the sandbox (environments, flags, configs through
their project). The `find*` helpers in `src/api/resolve.ts` do this; use them.

### Roles and permissions

Server keys have a role (`admin`, `editor`, or `viewer`; a null stored role
means `admin`). Members have one of those or `owner`, and dashboard requests
carry the member's role. `src/auth/permissions.ts`
maps each action to the lowest role that can take it, and it must match the
"Roles and permissions" table in the spec's overview. Every handler that writes,
or reads webhooks, API keys, or invitations, starts with `authorize(c, action)`.
Flag config writes call `authorizeConfigChange(c, env)` instead, which also
applies environment protection. Segment changes call it too, for every
environment where a rule uses the segment. Reads anyone in the organization can make need
no check. Only owners can make someone an owner or change an owner, and an
organization always keeps at least one owner (`last_owner`, 409).

### Conventions

- **Spec first.** Change `openapi/konfeaturely.yaml` before or with the code, never
  after. The Zod schemas validate input, but the spec is what clients and docs see,
  and the tests check responses against it.
- **IDs and keys.** IDs are prefixed random strings (`sbx_`, `key_`, `proj_`,
  `env_`, `flag_`, `seg_`, `rule_`, `req_`). Projects, environments, flags, and
  segments also have a user-chosen `key`. Path parameters accept either; keys can't contain
  underscores, so the two never collide.
- **API key secrets** start with `kf_sk_` (server) or `kf_ck_` (client). Only the
  SHA-256 hash and a 10-character prefix are stored. The secret is shown once.
- **License.** The project is MIT. The root `package.json`, both SDK manifests,
  and the spec's `info.license` all say `MIT`; keep them in step with `LICENSE`.
- **Timestamps** are stored as Unix milliseconds and returned as ISO 8601 UTC to
  the second, through `iso()` in `src/api/time.ts`.
- **Responses** use snake_case. Build them with the `format*` functions, not
  inline objects.
- **Lists** use cursor pagination (`limit` 1-100, default 20; `cursor`) and return
  `{ data, has_more, next_cursor }`. Use `paginate()` from `src/api/pagination.ts`.
- **Multi-row writes** go through `db.batch([...])` so they succeed or fail together.
- **Deletes cascade in code.** SQLite foreign keys aren't enforced, so a handler
  that deletes a parent also deletes its children in the same batch. A new table
  that hangs off an organization must also be added to `deleteOrganization()` in
  `src/api/sandbox-cleanup.ts`.
- **Uniqueness conflicts:** catch the insert error with `isUniqueViolation()` and
  throw a 409 `key_already_exists`.
- **Audit events:** a handler that changes a flag, flag config, segment, environment
  protection, the organization, a member, an invitation, or an API key inserts a
  `newEvent(c.var.auth, {...})` row in the same batch as the change, then calls
  `publish()` for flag events. Skip both when nothing changed.
- **Optional request bodies:** add `middleware: [allowEmptyJsonBody] as const`
  to the route, so clients that always send `Content-Type: application/json`
  can leave the body empty. Without it an empty body is a 400 `invalid_json`.
- **New routes:** define them with `createRoute` in a file under
  `src/api/routes/`, export a `register*` function, and call it in `createApp()`.

## Data model

Defined in `src/db/schema.ts`. All tables are SQLite; JSON columns are stored as text.

| Table | Key columns | Notes |
| --- | --- | --- |
| `sandboxes` | `id`, `slug`, `name`, `claimed_at`, `created_at`, `updated_at`, `expires_at` | The organizations table (the name stays for deploy safety). An unclaimed sandbox lives 7 days (`SANDBOX_LIFETIME_MS` in `routes/sandbox.ts`), then it and all its rows are deleted by `src/api/sandbox-cleanup.ts`; a claimed one never expires. Unique on `slug`. |
| `users` | `id`, `email`, `name`, `email_verified`, `image` | Better Auth's user model. Unique on `email`. |
| `sessions`, `accounts`, `verifications`, `auth_rate_limits` | | Better Auth's own tables (sign-in sessions, linked GitHub accounts, emailed-link tokens, sign-in rate limits). Only Better Auth reads and writes them. |
| `members` | `id`, `sandbox_id`, `user_id`, `role` | One row per person per organization. Unique on (`sandbox_id`, `user_id`). |
| `invitations` | `id`, `sandbox_id`, `email`, `role`, `token_hash`, `inviter_*`, `expires_at`, `accepted_at`, `revoked_at` | Status is worked out from the timestamps. Lives 7 days. |
| `api_keys` | `id`, `sandbox_id`, `type` (`server` or `client`), `role`, `prefix`, `secret_hash`, `revoked_at` | Unique on `secret_hash`. A sandbox can't revoke its last server key. |
| `projects` | `id`, `sandbox_id`, `key`, `name` | Unique on (`sandbox_id`, `key`). New projects get default environments. |
| `environments` | `id`, `project_id`, `key`, `name`, `protected`, `allowed_roles` (JSON) | Unique on (`project_id`, `key`). A project can't delete its last environment. |
| `flags` | `id`, `project_id`, `key`, `type`, `variations` (JSON), `tags` (JSON), `archived_at` | Unique on (`project_id`, `key`). Types: `boolean`, `string`, `number`, `json`. Boolean flags default to `on`/`off` variations. |
| `rate_limits` | (`bucket`, `window_start`), `count` | One row per key or IP per minute. Old windows are pruned. |
| `idempotency_keys` | (`scope`, `key`), `request_hash`, `status`, `response_status`, `response_body` | Saved POST responses. Ignored and pruned after 24 hours. |
| `segments` | `id`, `project_id`, `key`, `name`, `included` (JSON), `excluded` (JSON), `match` (`all` or `any`), `conditions` (JSON) | Unique on (`project_id`, `key`). The same in every environment. Rules name segments by key. Can't be deleted while a rule uses it. |
| `flag_configs` | (`flag_id`, `environment_id`), `enabled`, `default_variation`, `off_variation`, `rules` (JSON), `rollout` (JSON) | One row per flag per environment, created whenever a flag or an environment is created. |
| `events` | `id`, `sandbox_id`, `project_id` (null for org-wide events), `type`, `flag_id`, `environment_id`, `actor_type`, `actor_id`, `actor_name`, `actor_key_id`, `diff` (JSON) | The audit log. Also holds `webhook.test` events, which are never listed. |
| `webhooks` | `id`, `project_id`, `url`, `events` (JSON), `secret`, `enabled` | Webhook endpoints. |
| `webhook_deliveries` | `id`, `webhook_id`, `event_id`, `status`, `attempts`, `response_code`, `next_attempt_at` | One per event per endpoint. Retried until it succeeds or reaches 5 attempts. |

Hierarchy: organization (sandbox) → API keys, members, invitations, and projects → environments, flags, segments, webhooks, and
events → one flag config for each (flag, environment) pair, and deliveries per
webhook.

A **rule** matches one context `attribute` with an `operator` (`in`, `not_in`,
`contains`, `starts_with`, `ends_with`, `lt`, `lte`, `gt`, `gte`) against
`values`, or checks segment membership (`in_segment`, `not_in_segment`, with
segment keys as `values` and a null `attribute`), and serves either a
`variation` or a `rollout`. A **segment** is a named group of contexts: listed
keys plus attribute conditions (all or any must match). A **rollout** splits
traffic by integer `weights` that add up to 100, bucketed by a context attribute
(`bucket_by`, default `key`).

New sandboxes are seeded from `src/api/seed.ts` with a demo project, three
environments, a `beta-testers` segment, and four flags set up so every evaluation
reason shows up somewhere. `new-checkout`'s second rule targets the segment in
staging and production. If you change seed data, keep those properties.

## Evaluation

`src/eval/engine.ts` decides which variation a context gets. The order is fixed
and the docs depend on it: archived or missing flag (`FLAG_NOT_FOUND`), flag off
(`OFF`), rules top to bottom with the first match winning (`RULE_MATCH`; a rule
can check segment membership), the
environment's rollout (`ROLLOUT`), then the default variation (`DEFAULT`).
Bucketing is deterministic, so the same flag and context always get the same
variation. `src/api/routes/evaluate.ts` only loads rows and calls the engine.
See [.claude/docs/evaluation.md](.claude/docs/evaluation.md) for the details.

## Database and migrations

- `getDb()` connects on first use to `TURSO_DATABASE_URL`, or to `file:local.db`
  when it's unset. On Vercel it throws a clear error if the URL is missing,
  because Vercel's file system is read-only.
- To change the schema: edit `src/db/schema.ts`, run `npm run db:generate`, and
  commit the new SQL file in `drizzle/` with its updated `meta/` snapshot and
  journal. Never edit a migration that's already on `main`; add a new one.
- **Migrations run automatically on deploy.** `npm run build` is
  `drizzle-kit migrate && next build`, so every Vercel build (preview and
  production) migrates Turso when the `TURSO_*` env vars are set. Previews and
  production share one database, so migrations must be safe to run against live
  data and must stay compatible with the code that's still deployed.
- `npm run db:migrate` targets `./local.db` unless `TURSO_DATABASE_URL` and
  `TURSO_AUTH_TOKEN` are exported in your shell. Vercel's env vars don't apply
  locally. Don't ask the project owner to run local database steps; automate them
  in the build or CI instead.

## Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `TURSO_DATABASE_URL` | Vercel (all environments) | The Turso database, such as `libsql://<db>.turso.io`. Leave unset locally to use `./local.db`. |
| `TURSO_AUTH_TOKEN` | Vercel (all environments) | Turso auth token. Not needed for a local file. |
| `VERCEL` | Set by Vercel | `getDb()` uses it to refuse the local-file fallback on Vercel. |
| `RESEND_API_KEY` | Vercel (optional) | Sends sign-in and invitation emails. Without it, email sign-in is hidden on Vercel and emails are logged locally. |
| `EMAIL_FROM` | Vercel (optional) | The sender. Defaults to Resend's test sender, which only delivers to the Resend account's own address. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Vercel (optional) | Turn on "Continue with GitHub". |
| `BETTER_AUTH_SECRET` | Vercel (optional) | Signs session cookies. Defaults to a hash of `TURSO_AUTH_TOKEN`. |
| `BETTER_AUTH_URL` | Optional | The site's public URL. Defaults to Vercel's URL for the deploy, or `http://localhost:3000`. |
| `SANDBOX_HOURLY_LIMIT` | Vercel (optional) | How many sandboxes the whole site can create per hour (default 100). `0` stops new sandboxes. Each IP is also limited to 10 an hour. See [.claude/docs/rate-limits-idempotency.md](.claude/docs/rate-limits-idempotency.md). |
| `ALLOWED_GITHUB_IDS` | Vercel (optional) | Limits sign-in to these GitHub accounts (numeric user IDs, comma-separated) and turns email sign-in off. Unset means anyone can sign in. The public API and `POST /v1/sandbox` are unaffected. See [.claude/docs/auth.md](.claude/docs/auth.md#limiting-sign-in). |

`.env.example` lists the variables. `.env*` files are gitignored; never commit secrets.

## Testing

```sh
npm test            # Vitest
npm run typecheck   # tsc --noEmit
npm run lint:spec   # Redocly: lint the spec and check every example against its schema
npm run sdk:build   # compile the TypeScript SDK to sdks/typescript/dist
```

- `.npmrc` sets `legacy-peer-deps`, because Better Auth lists optional peers
  (SvelteKit and others) whose own peers clash with Vitest 3 under npm 10.
- `tests/setup.ts` gives each test file a fresh temporary SQLite database with
  every migration applied, so tests need no setup and don't touch `local.db`.
- Tests call the Hono app in process (`app.request`). No server runs.
- **Responses are validated against the spec.** Use `contract(method, specPath,
  path, opts)` from `tests/helpers.ts`. It calls the API and checks the status and
  body against the matching operation in `openapi/konfeaturely.yaml` using Ajv
  (`tests/spec.ts`). An undocumented status code or a schema mismatch fails the
  test. Use `call()` only when you don't want the contract check.
- `newSandbox()` in `tests/helpers.ts` creates a sandbox and returns its keys and
  demo project.
- Every new endpoint needs contract tests for its success responses and its
  documented errors.
- `npm test` also runs the Python SDK's tests (it needs `python3`; the test is
  skipped without it). A change to `POST /v1/evaluate/batch` or its result shape
  must update both SDKs; see [.claude/docs/sdks.md](.claude/docs/sdks.md).

CI (`.github/workflows/ci.yml`) runs on every PR and push to `main`:
`npm ci`, `lint:spec`, `typecheck`, `test` (with Python 3.12 set up for the Python SDK), `sdk:build`, then `build`. In CI, `build` migrates a
throwaway `local.db`, since no Turso variables are set.

**Live contract tests.** `npm run test:live` with `KONFEATURELY_BASE_URL` set walks
every endpoint of a deployed API over HTTP and checks each response against the
spec. `.github/workflows/live-contract.yml` runs it after every production deploy
(and by hand against any URL), so its result on a `main` commit tells you whether
that deploy works. See
[.claude/docs/live-contract-tests.md](.claude/docs/live-contract-tests.md).

## Running locally

```sh
npm install
npm run db:migrate   # creates ./local.db
npm run dev          # http://localhost:3000/v1/health
npm run preview:spec # browse the spec as reference docs
npm run build && npm run screenshots  # dashboard screenshots in ./screenshots
```

Vercel preview URLs (`*.vercel.app`) aren't reachable from Claude's cloud
containers. To check production, read the "Live contract tests" workflow result
on the merge commit instead of asking the project owner. `GET /v1/health`
returns the deployed `commit`.

## Status

Every endpoint in the spec is implemented: health, sandbox, API keys, projects,
environments, flags (including archive and unarchive), flag configs (including
toggle), evaluation, webhooks (signed deliveries, retries, test events), and
audit events, plus rate limits and idempotency keys, and segments (reusable groups
of contexts that rules target with `in_segment` and `not_in_segment`; see
[.claude/docs/segments.md](.claude/docs/segments.md)).

**Phase 2** (accounts, organizations, roles, and a dashboard) is done:
the API side (organization, members, invitations, key roles, environment
protection, the org audit log) and sign-in (email links and GitHub, claiming a
sandbox, creating an organization, accepting an invitation). Sign-in methods only
appear once their environment variables are set; see
[.claude/docs/auth.md](.claude/docs/auth.md). The dashboard covers everything
the API does: projects, flags, the flag editor (rules and rollouts), segments,
environments and protection, webhooks, API keys, members and invitations
(including making owners), the audit log, and organization settings.
`npm run screenshots` captures every dashboard page for the docs; see
[.claude/docs/screenshots.md](.claude/docs/screenshots.md).
See [.claude/docs/phase-2-accounts.md](.claude/docs/phase-2-accounts.md).

Expired sandboxes are deleted with all their data; see
[.claude/docs/sandbox-cleanup.md](.claude/docs/sandbox-cleanup.md).

TypeScript and Python SDKs in `sdks/` evaluate flags with caching, background
refresh, and fallbacks to defaults. They aren't published to npm or PyPI yet. See
[.claude/docs/sdks.md](.claude/docs/sdks.md).

Nothing else is planned right now.

## Further docs

Deeper notes live in `.claude/docs/`. Add a file there for any subsystem or
decision that needs more than a paragraph here, and link it below.

- [.claude/docs/README.md](.claude/docs/README.md): what belongs in that folder and how to write it.
- [.claude/docs/evaluation.md](.claude/docs/evaluation.md): evaluation order, rule matching, and bucketing.
- [.claude/docs/live-contract-tests.md](.claude/docs/live-contract-tests.md): the live contract suite, its CI workflow, and the published spec URL.
- [.claude/docs/webhooks-events.md](.claude/docs/webhooks-events.md): audit events, webhook signing, deliveries, and how retries run without cron.
- [.claude/docs/sandbox-cleanup.md](.claude/docs/sandbox-cleanup.md): how expired sandboxes are found and deleted, and what to update when you add a table.
- [.claude/docs/rate-limits-idempotency.md](.claude/docs/rate-limits-idempotency.md): how requests are counted and how idempotent replays work.
- [.claude/docs/auth.md](.claude/docs/auth.md): sign-in with Better Auth, the claim and invitation flows, email, and the one-time setup for Resend and GitHub.
- [.claude/docs/dashboard.md](.claude/docs/dashboard.md): how the dashboard calls the API as a member, its pages, and how to add one.
- [.claude/docs/screenshots.md](.claude/docs/screenshots.md): the dashboard screenshot script, its demo data, and the Actions workflow that runs it.
- [.claude/docs/sdks.md](.claude/docs/sdks.md): how the TypeScript and Python SDKs cache, refresh, and fall back, and how they're tested.
- [.claude/docs/segments.md](.claude/docs/segments.md): segments' design decisions, where the checks live, and how the feature was built.
- [.claude/docs/phase-2-accounts.md](.claude/docs/phase-2-accounts.md): Phase 2 design decisions (organizations, roles, protection) and the order of work.
