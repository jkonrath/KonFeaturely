# Live contract tests and the published spec

## Live contract tests

`tests/live/api.test.ts` walks the whole API over HTTP against a deployed URL,
in order: health and the served spec, sandbox (with an idempotent replay), auth
errors, API keys, projects, environments, flags, flag configs, evaluation,
webhooks and deliveries, the audit log, then cleanup. Every response goes
through the same `checkResponse()` contract check as the in-process tests
(`tests/spec.ts`), so a deploy that drifts from `openapi/konfeaturely.yaml` fails.

- **Run it:** `KONFEATURELY_BASE_URL=https://... npm run test:live`. It uses
  `vitest.live.config.ts`, which has no database setup. The default `npm test`
  excludes `tests/live`.
- **Locally:** `npm run build && npx next start`, then point it at
  `http://localhost:3000`.
- **In CI:** `.github/workflows/live-contract.yml` runs on every successful
  Vercel deployment (Vercel posts a GitHub `deployment_status`), checking out the
  deployed commit and testing the deployment's URL. It can also be run by hand
  from the Actions tab with any URL. Claude's cloud containers can't reach
  `*.vercel.app`, so this workflow is how agents learn whether a deploy works:
  read its result on the PR's commit.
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
