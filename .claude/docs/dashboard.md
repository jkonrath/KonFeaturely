# The dashboard

The dashboard lives under `app/app/` and is for signed-in members of an
organization. It's built from React server components, a few client components,
and server actions, styled with Tailwind CSS 4.

## How it reads and writes data

The dashboard doesn't query flags, environments, or anything else the API covers.
It calls the API in process, as the member:

```ts
const m = await requireMember(orgId); // src/dashboard/context.ts
const result = await callApi<Flag>(m.auth, "PATCH", apiPath(["projects", project, "flags", flag]), body);
```

- `requireMember(orgId)` sends signed-out visitors to `/sign-in` and returns a
  404 to anyone who isn't a member, so organization IDs in URLs can't be probed.
  It's wrapped in React's `cache()`, so a layout and its page share one lookup.
- `memberAuth()` builds the API's `Auth` for the member: the organization,
  `keyId` set to the member's ID, `keyType: "server"`, the member's `role` (which
  can be `owner`), and a `user` actor.
- `callApi()` (`src/dashboard/api.ts`) runs `app.request(path, init, { dashboardAuth })`.
  `authenticate` (`src/api/auth.ts`) takes `c.env.dashboardAuth` in place of an
  API key. The Next.js route (`app/v1/[[...route]]/route.ts`) hands requests to
  the app with no `env`, so nothing from the network can set it. A test in
  `tests/dashboard.test.ts` calls that route to make sure.
- Rate limits skip dashboard calls. Idempotency keys don't apply, since the
  dashboard sends none.

Why this way: the API already has the validation, the role checks, environment
protection, audit events, and webhook deliveries. Going through it means the
dashboard can't drift from what the API allows, and every dashboard change shows
up in the audit log with the person who made it. Role error messages read
"Your role in this organization..." for members instead of mentioning API keys.

## Pages

| URL | What's there |
| --- | --- |
| `/app` | Redirects to the person's first organization, or to `/welcome` if they have none. |
| `/app/{org}` | Redirects to the oldest project's flags. |
| `/app/{org}/projects` | The project list and a form to create one. |
| `/app/{org}/projects/{project}/flags` | Flags with an on/off switch per environment, active or archived, search, and the New flag dialog. |
| `/app/{org}/projects/{project}/flags/{flag}?env={environment}` | One environment's config: on/off, targeting rules, the rollout for everyone else, and the off variation. Below it, the flag's name, tags, description, and variations. Archive and unarchive. |
| `/app/{org}/projects/{project}/segments` | Segments with a summary of who's in each, and a form to create one (editors and up). |
| `/app/{org}/projects/{project}/segments/{segment}` | The segment editor (name, included and excluded keys, conditions with all or any), delete, and the flags and environments whose rules use it. Locked when a protected environment the member can't change uses it. |
| `/app/{org}/projects/{project}/environments` | Rename, delete, and protect environments, and create new ones. |
| `/app/{org}/projects/{project}/webhooks` | Webhook endpoints, and a form to add one. Admins and owners only. |
| `/app/{org}/projects/{project}/webhooks/{webhook}` | The signing secret (hidden until shown), recent deliveries with retry, a test event, settings, and delete. |
| `/app/{org}/members` | Members with their roles (owners can make owners), remove or leave, and invitations for admins and owners. |
| `/app/{org}/api-keys` | API keys, a form to create one (the secret is shown once, in `SecretBox`), and revoke. Admins and owners only. |
| `/app/{org}/audit-log` | The organization's audit log, filtered by event type, project, or people versus keys, 50 at a time. |
| `/app/{org}/settings` | The organization's name and slug, and its details. |

The shell (`app/app/[org]/layout.tsx`) has the organization switcher, the
member's role, the project sidebar (`_ui/nav.tsx`), and sign-out.

## Permissions in the UI

Pages hide or disable controls the member can't use, with `m.can(action)` and
`lockReason(role, environment)` (`app/app/[org]/projects/[project]/data.ts`),
both built on `src/auth/permissions.ts`. That's only for a clearer UI: the API
call still decides, and its error message is shown if it says no.

## Forms and actions

- All server actions are in `app/app/actions.ts`. Each one calls
  `requireMember()` itself, because a server action can be called without its
  page. Form actions take `(state, formData)` and return `{ error, done }` for
  `ActionForm` (`_ui/client.tsx`), which shows the error under the form.
- After a change, actions call `revalidatePath("/app/{org}", "layout")`.
- The flag config editor (`flags/[flag]/config-editor.tsx`) is a client
  component that keeps a draft and sends the whole config with `saveConfig()`
  (a `PUT`). It checks rollouts add up to 100 and that rule values parse before
  sending; the API checks everything again.
- Rule values are typed as a comma-separated list, with a "values are" choice of
  text, numbers, or true/false, because the engine compares types strictly
  (`"5"` doesn't match `5`). `lt`, `lte`, `gt`, and `gte` always use numbers, and
  `contains`, `starts_with`, and `ends_with` always use text.
- Segment rules in the flag editor (`is in segment`, `is not in segment`) have
  no attribute and pick one segment from a list. A rule the API gave several
  segment keys shows them as typed text instead. The segment editor
  (`segments/[segment]/segment-editor.tsx`) works like the config editor: a
  client draft saved whole with `saveSegment()` (a `PATCH`).
- A one-time value from the API, such as a new key's secret, goes back in the
  action state's `secret` and `ActionForm` shows it in `SecretBox`.
- `Input`, `Select`, and `Textarea` are full width unless you pass a `w-*`
  class.
- Variations are edited as text, one `key = value` per line. Display names
  aren't in the text box, so `updateFlag` keeps the names variations already had.

## Adding a page

1. Add the route under `app/app/[org]/...` and start it with `requireMember(org)`.
2. Read with `getOrThrow()` or `callApi()`; add any missing response type to
   `src/dashboard/types.ts`, copied from the spec.
3. Put writes in `app/app/actions.ts` as server actions that call the API.
4. Add the link to `_ui/nav.tsx`.
5. Check it in a browser against `next start` (see below).

## Checking it in a browser

Locally, without `RESEND_API_KEY`, sign-in emails are logged to the server's
output, so a Playwright script can sign in: build, run
`BETTER_AUTH_URL=http://localhost:3100 npx next start -p 3100 > next.log`, create
a sandbox with `POST /v1/sandbox`, sign in at `/sign-in`, read the link from
`next.log`, and claim the sandbox at `/welcome` with its server key.

`scripts/screenshots.mjs` does all of this and visits every page; it's the
quickest check that a dashboard change didn't break a flow. See
[screenshots.md](screenshots.md).
