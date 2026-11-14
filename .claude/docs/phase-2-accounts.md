# Phase 2: organizations, members, and roles

Phase 2 adds user accounts, organizations, roles, and a dashboard, while the Phase 1
API keeps working. This doc records the API design decisions behind it and the order
the work lands in. The spec (`openapi/konfeaturely.yaml`) is the contract; this file
explains why it looks the way it does.

## Order of work

Each step is its own PR, and Jon reviews each one before the next starts.

1. **Spec** (done): organization, members, invitations, environment protection, the
   org-wide audit log, key roles, and `actor` on events. The new endpoints are
   documented but not implemented yet; they return 404 until their step lands.
2. **Data model**: the sandbox becomes the organization root (claimable), plus users,
   members, invitations, key roles, environment protection, and event actors.
3. **Auth**: Better Auth with Drizzle, email through Resend, and sign-up that claims a
   sandbox.
4. **Permissions**: one module that both the API and the dashboard call.
5. **Dashboard** pages, then environment protection in the UI.
6. **Screenshots**: a Playwright script that seeds demo data and captures the dashboard.

## Decisions

- **A sandbox is an unclaimed organization.** Claiming it at sign-up sets
  `claimed_at`, clears `expires_at`, and makes the user the owner. Its keys and data
  keep working. `POST /v1/sandbox` stays public, because the quickstart depends on it.
- **IDs.** Organizations that began as sandboxes keep their `sbx_` ID, so nothing a
  reader already copied breaks. Organizations created at sign-up get `org_`. New
  prefixes: `usr_` (users), `mem_` (members), `inv_` (invitations).
- **Roles.** Members are `owner`, `admin`, `editor`, or `viewer`. Server keys are
  `admin`, `editor`, or `viewer`, and default to `admin`, so every Phase 1 key keeps
  full access. Keys can never be owners, so owner-only actions (promoting to owner,
  changing or removing an owner, deleting the org) exist only in the dashboard.
  Client keys have no role.
- **The permissions matrix lives in the spec's overview** ("Roles and permissions").
  The permissions module must match it, and the admin docs are written from it.
- **Environment protection limits by role.** No approval workflow. A protected
  environment's flag configs (PUT and toggle) can be changed only by roles in
  `allowed_roles`, plus owners. Flag definitions are shared across environments, so
  protection doesn't cover them.
- **One event shape.** `Event` gains `actor` (`user` or `api_key`) and `project_id`
  becomes nullable for org-wide events. `actor_key_id` stays for older clients.
  Webhooks still deliver only `flag.*` events.
- **The API stays key-authenticated.** The admin endpoints use bearer keys like
  everything else. The dashboard signs people in with sessions and calls the same
  permission checks.

## Temporary shims

Until the data model step lands, `src/api/format.ts` fills the new response fields
with fixed values that match today's behavior: every server key reports
`role: "admin"`, every environment reports protection off, and every event's
`actor` is its API key with `name: null`. Replace them with real columns in step 2.
