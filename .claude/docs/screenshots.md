# Dashboard screenshots

`scripts/screenshots.mjs` captures every dashboard page with realistic demo data,
for the docs site. Run it with:

```sh
npm run build && npm run screenshots
```

Or, without a local checkout: open the repo's **Actions** tab, pick **Dashboard
screenshots**, and click **Run workflow**. When the run finishes, its summary page
has a `dashboard-screenshots` zip with the PNGs (kept 30 days).

## What it does

1. Makes a throwaway SQLite database in the temp folder and migrates it, so every
   run starts from the same state and never touches `local.db` or Turso.
2. Starts the built app (`next start`) on port 3200 with `RESEND_API_KEY`,
   `GITHUB_*`, and `TURSO_AUTH_TOKEN` removed from its environment. Sign-in
   emails are then logged to the server's output, and the script reads the links
   from there.
3. Creates a sandbox, signs in as `dana@example.com`, and claims it as "Acme".
4. Fills it in, mostly through the dashboard so the audit log shows a person:
   an "Early access" segment (three keys, and plan or email conditions with
   "any"), a string flag `button-color` with a country rule, a rule for the
   segment, and a 70/30 rollout in Production, two toggles made with the server key (so the audit log also
   shows an API key), Production protected from editors, a webhook endpoint
   with a test delivery, a "CI pipeline" API key, and two invitations, one
   accepted by `lee@example.com` (an editor) and one left pending.
5. Saves a full-page PNG of each page at 1440×900, device scale 2.

| File | Page |
| --- | --- |
| `01-home.png` | Landing page |
| `02-sign-in.png` | Sign-in |
| `03-welcome.png` | First-run setup, with the claim form filled in |
| `04-flags.png` | Flag list |
| `05-new-flag.png` | New flag dialog (viewport only) |
| `06-flag-detail.png` | Flag editor in Production: an attribute rule, a segment rule, and a rollout |
| `07-environments.png` | Environments, Production protected |
| `08-webhooks.png` | Webhook endpoints |
| `09-webhook-detail.png` | One endpoint with its deliveries |
| `10-api-keys.png` | API keys, right after creating one (secret shown) |
| `11-accept-invitation.png` | Accepting an invitation |
| `12-members.png` | Members and pending invitations |
| `13-editor-protected.png` | The flag editor as an editor, locked by protection |
| `14-audit-log.png` | Audit log |
| `15-settings.png` | Organization settings |
| `16-projects.png` | All projects |
| `17-segments.png` | Segment list |
| `18-segment-detail.png` | One segment: keys, conditions, and the flag that uses it |

The webhook points at `example.com`, which doesn't accept deliveries, so the
delivery shows as pending (retrying) or failed. Every ID, key, and secret in the
images comes from the throwaway database.

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `SCREENSHOTS_DIR` | `./screenshots` (gitignored) | Where the PNGs go. |
| `SCREENSHOTS_PORT` | `3200` | The port the app runs on. |
| `CHROMIUM_PATH` | Playwright's own | A Chromium binary to use instead, such as `/opt/pw-browsers/chromium` in Claude's cloud containers. |

## Changing it

The script finds elements by their ids and `aria-label`s (for example
`[aria-label='Rule 1 attribute']`), so renaming a label in the dashboard can
break it. Run it after changing a page it visits, and keep this table in step
with the files it writes.
