# Live contract tests and the published spec

## Live contract tests

`tests/live/api.test.ts` walks the whole API over HTTP against a deployed URL,
in order: health and the served spec, sandbox (with an idempotent replay), auth
errors, API keys, projects, environments, flags, flag configs, evaluation,
webhooks and deliveries, the audit log, the organization with key roles and environment protection, the sign-in page and auth routes (signed out), then cleanup. Every response goes
through the same `checkResponse()` contract check as the in-process tests
(`tests/spec.ts`), so a deploy that drifts from `openapi/konfeaturely.yaml` fails.

- **Run it:** `KONFEATURELY_BASE_URL=https://... npm run test:live`. It uses
  `vitest.live.config.ts`, which has no database setup. The default `npm test`
  excludes `tests/live`.
- **Locally:** `npm run build && npx next start`, then point it at
  `http://localhost:3000`.
- **In CI:** `.github/workflows/live-contract.yml` runs after every production
  deploy. Vercel reports deploys to GitHub as commit statuses (context
  `Vercel`), not GitHub deployments, so the workflow listens for `status`
  events. When a commit on `main` gets a successful Vercel status, the workflow
  polls production's `/v1/health` until its `commit` field (from Vercel's
  `VERCEL_GIT_COMMIT_SHA`) matches, then runs the suite. Previews aren't tested
  automatically, because the status doesn't carry the preview URL. Run the
  workflow by hand from the Actions tab with a preview URL to test one.
- **Checking a deploy:** Claude's cloud containers can't reach `*.vercel.app`,
  so read this workflow's result on the merge commit to learn whether
  production works.
- **Gotcha:** a workflow first tried `deployment_status`, which never fired,
  because this Vercel project doesn't create GitHub deployments. Also,
  `status` and `deployment_status` workflows only run from the copy of the
  workflow file on `main`, so a PR can't test changes to the workflow itself.
- **State:** the suite creates its own sandbox, so it needs no secrets. Each run
  leaves an empty sandbox behind (projects it creates are deleted) until sandbox
  cleanup exists.
- **Rate limits:** each key gets 60 requests a minute, so the suite spreads its
  calls over the sandbox's server key, a second server key it creates, and the
  client key. Keep each key under about 40 calls when you add steps. Sandbox
  creation is limited per IP, which allows about 30 runs a minute from one runner.
- **Webhook deliveries** go to `https://example.com/...`, which rejects them.
  The suite only checks that deliveries are recorded and can be retried.

## The published spec

`npm run build` copies `openapi/konfeaturely.yaml` to `public/openapi.yaml`
(`npm run spec:copy`, also run by `npm run dev`), so every deployment serves the
spec it was built from at `/openapi.yaml`, for example
`https://konfeaturely.vercel.app/openapi.yaml`. That's the stable URL the docs
repo imports. `public/openapi.yaml` is gitignored; edit the file in `openapi/`.
The live suite checks that the served spec matches the one in the checkout.
