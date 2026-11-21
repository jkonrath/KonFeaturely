# SDKs

How the hand-written SDKs in `sdks/` work, and the rules for changing them.

## What's there

- `sdks/typescript/`: the `konfeaturely` npm package. One file, `src/index.ts`,
  no dependencies. Built with `npm run sdk:build` from the repo root (or `npm run
  build` in the folder), which writes the gitignored `dist/`.
- `sdks/python/`: the `konfeaturely` Python package, `src/konfeaturely/client.py`,
  standard library only, Python 3.9+.

Neither is published to npm or PyPI yet. These are separate from any clients
generated from the spec in the docs repo: those are thin wrappers over every
endpoint, while these only evaluate flags, with caching and fallbacks.

## Design

Both SDKs share the same shape and names (camelCase in TypeScript, snake_case in
Python):

- **One request for every flag.** They call only `POST /v1/evaluate/batch` and
  keep the results as a `Flags` snapshot. Flag checks read the snapshot and never
  touch the network. Evaluation stays on the server; the SDKs never evaluate rules
  themselves, so `src/eval/engine.ts` is the only engine.
- **Two modes.** `identify(context)` sets one current user and refreshes on a timer
  (`setInterval` with `unref()`, or a daemon thread), for front ends and
  single-user apps. `evaluate(context)` is for servers: it caches each context's
  snapshot for `refreshInterval`, keyed by the context key plus sorted
  attributes, at most 1,000 contexts (oldest dropped first).
- **Never throw on a failed request.** Errors go to `onError`. `identify()` and
  `refresh()` keep the last good snapshot. `evaluate()` serves the last snapshot
  for that context and waits 5 seconds before retrying it, so an outage doesn't add
  an API call to every request. With no snapshot at all, every check returns the
  caller's default.
- **Type-safe defaults.** `getValue(flag, fallback)` returns the fallback when the
  value's type doesn't match it, so a flag changed from boolean to string can't
  break a caller. `FLAG_NOT_FOUND` and `null` values also return the fallback.
- The default refresh is 60 seconds, which fits the API's 60 requests per minute
  per key.

## Tests

- `tests/sdk-typescript.test.ts` runs the TypeScript SDK against the real Hono app
  in process (its `fetch` option is pointed at `app.request`), plus unit tests with
  a scripted `fetch`.
- `tests/sdk-python.test.ts` serves the Hono app on a localhost port and runs
  `python3 -m unittest discover -s sdks/python/tests` with `KONFEATURELY_BASE_URL`
  and `KONFEATURELY_CLIENT_KEY` set, so the Python unit tests and the `AgainstTheApi`
  tests both run. It's skipped when `python3` isn't installed. CI installs Python.
- The tests rely on the seeded demo project (`src/api/seed.ts`). If you change the
  seed, update them.

## When you change the API

If you change `POST /v1/evaluate/batch`, its request or result shape, the error
body, or the evaluation reasons, update both SDKs and their READMEs in the same PR.

## Browsers

The TypeScript SDK works in web pages on any site, because the evaluate endpoints
allow CORS from every origin (`src/api/cors.ts`). Only those endpoints and the
health check do, since everything else needs a server key. If the SDK ever calls
another endpoint, add it to `BROWSER_PATHS` only if a client key can use it.
