# KonFeaturely

A small demo feature-flag API, built spec-first to showcase API documentation.
Teams create flags per project and environment, set targeting rules and percentage
rollouts, and evaluate flags for a user or any other context.

## Repository layout

| Path | What's there |
| --- | --- |
| `openapi/` | The OpenAPI 3.1 spec, `konfeaturely.yaml`. It's the contract: the API and its tests follow it, and the docs repo imports it. |
| `app/` | The Next.js app that hosts the API (coming next). |
| `src/` | The Hono API, data layer, and evaluation engine (coming next). |

## Docs

The developer docs live in a separate repo, which imports `openapi/konfeaturely.yaml`
from this one and builds the Fern docs site, SDKs, and Postman collection from it. This
repo is the product; the docs repo is where the docs team works.

## Working on the spec

```sh
npm install
npm run lint:spec      # lint the spec and check every example against its schema
npm run preview:spec   # browse the spec as reference docs on localhost
```
