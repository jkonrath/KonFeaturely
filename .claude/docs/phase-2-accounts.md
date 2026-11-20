# Phase 2: organizations, members, and roles

Phase 2 adds user accounts, organizations, roles, and a dashboard, while the Phase 1
API keeps working. This doc records the design decisions behind it, how the data
model changed, and the order the work lands in. The spec
(`openapi/konfeaturely.yaml`) is the contract; this file explains why it looks the
way it does.

## Order of work

Each step is its own PR, and Jon reviews each one before the next starts.

1. **Spec** (done, PR #10): organization, members, invitations, environment
   protection, the org-wide audit log, key roles, and `actor` on events.
2. **Data model, permissions, and the API** (done): the tables below, the
   permissions module in `src/auth/permissions.ts`, role checks on every endpoint,
   and every new endpoint, working with API keys.
3. **Auth** (done): Better Auth with Drizzle (pointed at our `users` table), email
   through Resend, sign-up that claims a sandbox, and the page that accepts an
   invitation. Jon chose both sign-in methods: email link and GitHub. See
   [auth.md](auth.md).
4. **Dashboard**, in two PRs. The dashboard calls the API in process as the
   signed-in member, so the API's permission checks apply unchanged (see
   [dashboard.md](dashboard.md)).
   - 4a (done, PR #13): the shell, projects, flags with per-environment
     switches, the flag editor with rules and rollouts, and environments with
     protection.
   - 4b (done): API keys, webhooks, members and invitations, the audit log,
     and organization settings. Changing an owner's role (`PATCH
     /v1/members/{member}` now accepts `owner`, for owners only) and the
     `last_owner` guard landed with it.
5. **Screenshots** (done): `scripts/screenshots.mjs` seeds demo data and
   captures every dashboard page for the docs. See
   [screenshots.md](screenshots.md).

## Decisions

- **A sandbox is an unclaimed organization.** Claiming it at sign-up sets
  `claimed_at` and makes the user the owner. `expires_at` stays in the row but
  is ignored once `claimed_at` is set, and the API returns it as `null`. Its keys
  and data keep working. `POST /v1/sandbox` stays public, because the quickstart
  depends on it.
- **IDs.** Organizations that began as sandboxes keep their `sbx_` ID, so nothing a
  reader already copied breaks. Organizations created at sign-up get `org_`. New
  prefixes: `usr_` (users), `mem_` (members), `inv_` (invitations).
- **Roles.** Members are `owner`, `admin`, `editor`, or `viewer`. Server keys are
  `admin`, `editor`, or `viewer`, and default to `admin`, so every Phase 1 key keeps
  full access. Keys can never be owners, so owner-only actions (promoting to owner,
  changing or removing an owner, deleting the org) exist only in the dashboard.
  Client keys have no role.
- **The permissions matrix lives in the spec's overview** ("Roles and permissions").
  `src/auth/permissions.ts` must match it, and the admin docs are written from it.
- **Environment protection limits by role** (Jon chose this over approvals). A
  protected environment's flag configs (PUT and toggle) can be changed only by
  roles in `allowed_roles`, plus owners. Flag definitions are shared across
  environments, so protection doesn't cover them.
- **One event shape.** `Event` gains `actor` (`user` or `api_key`) and `project_id`
  is null for org-wide events. `actor_key_id` stays for older clients. Webhooks
  still deliver only `flag.*` events.
- **The API stays key-authenticated.** The admin endpoints use bearer keys like
  everything else. The dashboard will sign people in with sessions and call the
  same permission checks.
- **Our own organization tables, not Better Auth's organization plugin.** The
  plugin expects every inviter to be a user and has its own roles system, but here
  API keys can invite and the permissions module is ours. Better Auth will only
  handle sign-in (users, sessions, accounts).

## Deploy-safe schema changes

Previews and production share one Turso database, and a preview build migrates it
while production still runs the old code. So migration `0004` only adds things:

- The `sandboxes` table and every `sandbox_id` column keep their names. In code,
  `organizations` is an alias for `sandboxes`.
- New columns are nullable or have defaults, so old code can keep inserting rows.
  The code treats those gaps: a server key with no `role` is an admin key, a
  sandbox with no `slug` gets `sandbox-<id>`, an event with no actor columns uses
  `actor_key_id`, and the audit log finds events with no `sandbox_id` through their
  project.
- `events.project_id` became nullable with libSQL's `ALTER COLUMN`, which works on
  Turso and on local files.
- The migration backfills existing rows: slugs, `role = 'admin'` on server keys,
  and each event's organization and actor.

**Gotcha:** for this schema, `drizzle-kit generate` with the `turso` dialect
produced SQL that dropped and recreated every index in the database, including
indexes that didn't exist yet, which fails. The committed `0004` keeps only the
real changes and adds the backfill `UPDATE`s. Read a generated migration before
committing it.
