# KonFeaturely

A small demo feature-flag API. Teams create flags per project and environment, set targeting rules and percentage
rollouts, and evaluate flags for a user or any other context.

This was built spec-first to showcase API documentation. You probably don't want to actually use this for anything important.

## Repository layout

| Path | What's there |
| --- | --- |
| `openapi/` | The OpenAPI 3.1 spec, `konfeaturely.yaml`. It's the contract: the API and its tests follow it, and the docs repo imports it. |
| `app/` | The Next.js app. `app/v1/[[...route]]/route.ts` hands every `/v1` request to the Hono API. |
| `src/api/` | The Hono API: routes, errors, and IDs. |
| `src/db/` | The Drizzle schema and the libSQL/Turso client. |
| `drizzle/` | SQL migrations, generated from the schema. |
| `sdks/` | The TypeScript and Python SDKs apps use to check flags. Each has its own README. |
| `tests/` | Vitest tests, including contract checks of responses against the spec. |

## Docs

The developer docs live in a separate repo, which imports `openapi/konfeaturely.yaml`
from this one and builds the Fern docs site, SDKs, and Postman collection from it. This
repo is the product; the docs repo is where the docs team works.

## Running it locally

```sh
npm install
npm run db:migrate     # creates ./local.db when TURSO_DATABASE_URL isn't set
npm run dev            # http://localhost:3000/v1/health
npm test
```

In production, set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` (see `.env.example`).

## Working on the spec

```sh
npm run lint:spec      # lint the spec and check every example against its schema
npm run preview:spec   # browse the spec as reference docs on localhost
```

## License

KonFeaturely is released under the [MIT License](LICENSE). Copyright (c) 2026 Jon Konrath.
