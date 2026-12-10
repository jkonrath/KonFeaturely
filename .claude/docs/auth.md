# Sign-in, claiming, and invitations

How people get into the dashboard. API keys are a separate system
(`src/api/auth.ts`); this doc is about people and sessions.

## What Better Auth does, and what it doesn't

Better Auth (`src/auth/auth.ts`) handles sign-in only:

- **Email link** (its `magicLink` plugin): the person enters an address, gets a
  link that works once for 15 minutes, and is signed in. A new address creates a
  user. The token is stored hashed.
- **GitHub** (its built-in provider). A GitHub sign-in with the same verified
  email as an existing user links to that user, so one person is one user.
- Sessions are a cookie plus a row in `sessions`.

It uses our tables through its Drizzle adapter: `users`, `sessions`, `accounts`,
`verifications`, and `auth_rate_limits`. IDs get our prefixes (`usr_`, `ses_`,
and so on) through `advanced.database.generateId`. Its routes live under
`/api/auth/*` and are not in the OpenAPI spec, because they serve the dashboard,
not API clients.

Organizations, members, roles, and invitations are ours, not Better Auth's
organization plugin (see [phase-2-accounts.md](phase-2-accounts.md)).

## The flows

All in `src/auth/accounts.ts`, called from server actions in `app/`:

- **`/sign-in`** shows only the methods that are configured. After sign-in the
  person goes to `next` (a same-site path, checked by `safeNext()`) or `/welcome`.
- **`/welcome`** sends members to `/app`. Everyone else chooses:
  - **Claim a sandbox** by pasting one of its admin server keys.
    `claimSandbox()` sets `claimed_at`, makes the user the owner, and records
    `organization.claimed`. The key is the proof of ownership; client keys,
    editor and viewer keys, and revoked keys are refused.
  - **Create an organization**: `createOrganization()` makes an `org_` row,
    already claimed, with the demo project and the user as owner. It has no API
    keys until the dashboard's key page exists.
- **`/invite/<token>`**: `POST /v1/invitations` emails this link. The page asks
  the person to sign in with the invited address, then `acceptInvitation()` adds
  the member with the invited role and records `member.added`. The token is only
  in the email; the database has its SHA-256.
- **`/app`** is the dashboard. It opens the person's first organization; see [dashboard.md](dashboard.md).

Events from these flows have a `user` actor.

## Settings

`src/auth/config.ts` reads everything from the environment, and every value has
a fallback so a deploy without them still works:

| Setting | Fallback |
| --- | --- |
| Site URL (`BETTER_AUTH_URL`) | Vercel's production domain in production, the deploy's own URL on previews, `http://localhost:3000` locally. Preview branch URLs are trusted origins too. |
| Cookie signing key (`BETTER_AUTH_SECRET`) | A SHA-256 of `TURSO_AUTH_TOKEN`, so production needs no extra secret. Rotating the Turso token signs everyone out. |
| `RESEND_API_KEY` | Email sign-in is hidden on Vercel. Locally, emails are printed in the terminal, so you can copy the link. |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | The GitHub button is hidden. |
| `ALLOWED_GITHUB_IDS` | Anyone can sign in. See [Limiting sign-in](#limiting-sign-in). |

## Limiting sign-in

`ALLOWED_GITHUB_IDS` closes the dashboard to everyone but the listed GitHub
accounts, for when the site is public but shouldn't take new users yet. It's
read on every request, so setting or clearing it in Vercel takes effect at the
next deploy with no code change. While it's set:

- Only GitHub accounts whose numeric user ID is listed can sign in. The check is
  Better Auth's `user.validateUserInfo` hook in `src/auth/auth.ts`, which runs
  for new users, newly linked accounts, and every returning GitHub sign-in,
  with GitHub's fresh profile. Anyone else lands on `/sign-in?error=sign_in_closed`
  and no user is created.
- Email sign-in is off: the form is hidden (`emailEnabled()`), and a `hooks.before`
  middleware refuses `/sign-in/magic-link` with a 403, so no links are emailed.
- Sessions from before the list was set stop working: `currentUser()` checks
  `mayStaySignedIn()`, which needs the user to have a listed GitHub account
  linked (one indexed query per page). Their session rows stay until they expire.
- Invitations can still be created through the API, but accepting one needs a
  sign-in, so invited people outside the list can't get in.
- The API is unaffected: `POST /v1/sandbox`, API keys, `/openapi.yaml`, and the
  live contract tests keep working.

**Why IDs, not usernames.** A GitHub username can be renamed and then claimed by
someone else; the numeric ID never changes, and it's what Better Auth stores as
`accounts.account_id`, so the per-request check needs no extra column. To find an
account's ID, open `https://api.github.com/users/<username>` and read `id`.

**Why not Vercel Deployment Protection.** It puts a Vercel login in front of the
whole site, which would also block the public API, the `/openapi.yaml` URL the
docs repo imports, and the live contract tests after each deploy.

Tests: `tests/auth-allowlist.test.ts` runs whole GitHub sign-ins with GitHub's
side faked.

## One-time setup (project owner)

Each part is independent. Add the variables in Vercel under Settings →
Environment Variables, then redeploy.

**GitHub sign-in**

1. On GitHub: Settings → Developer settings → OAuth Apps → New OAuth App.
2. Homepage URL: `https://konfeaturely.vercel.app`. Authorization callback URL:
   `https://konfeaturely.vercel.app/api/auth/callback/github`.
3. Copy the Client ID, generate a client secret, and add them to Vercel as
   `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (Production only: the callback
   URL only matches production).

If GitHub sign-in fails, the person lands back on `/sign-in` with an
`?error=` code and a message. `invalid_code` means GitHub refused to exchange
the sign-in code for a token, which almost always means `GITHUB_CLIENT_SECRET`
doesn't match the OAuth app (generate a new secret on GitHub, paste it into
Vercel, and redeploy). `state_mismatch` means the browser came back from GitHub
with a sign-in attempt the site has no record of: an old tab, a double click,
or more than 10 minutes on GitHub. Trying again from `/sign-in` fixes it. Errors
that can't be traced to an attempt use `onAPIError.errorURL`, which is also
`/sign-in`. The Vercel function log has GitHub's own error next to
"GitHub OAuth token exchange failed". Settings are trimmed, so a stray space or
newline pasted with a value doesn't matter.

**Email sign-in and invitations**

1. Create a Resend account and an API key, and add it to Vercel as
   `RESEND_API_KEY`.
2. Without a verified domain, Resend only delivers to the account's own email
   address. To email anyone else, verify a domain in Resend and set `EMAIL_FROM`
   to an address on it, such as `KonFeaturely <hello@example.com>`.

## Testing

- `tests/accounts.test.ts` signs in through the real Better Auth handler: it
  requests a link, reads it from `outbox` (`src/email/send.ts`), follows it, and
  checks the session. It also covers claiming, creating, and accepting.
- `tests/auth-github.test.ts` checks the redirect to GitHub and the settings
  fallbacks. The GitHub callback itself can't run without GitHub.
- **Gotcha:** Better Auth skips its origin check when it detects a test
  environment, so tests can't prove that cross-site requests are refused. A real
  server does refuse them ("Invalid origin" in the log).
- **Gotcha:** the auth instance is created once per process and reads the
  environment then. A test that needs different settings must set them before
  importing `@/auth/auth`, in its own file.
- To try it by hand: `npm run build && npx next start`, open `/sign-in`, and copy
  the link from the terminal.
