# .claude/docs

Deeper notes for agents working on KonFeaturely. [AGENTS.md](../../AGENTS.md) is the
overview; this folder holds the detail that doesn't fit there.

## What goes here

- How a subsystem works, when it's more than a paragraph in AGENTS.md (for example,
  the evaluation engine, rate limiting, idempotency, or webhook delivery).
- A design decision and the reason for it, so nobody undoes it by accident.
- A gotcha you hit and how to avoid it.

## How to write a doc

- One Markdown file per subject, named in kebab-case, such as `evaluation.md`.
- Start with one or two sentences on what the doc covers.
- Point to the code by path (`src/api/...`) rather than copying it.
- Link the new file from the "Further docs" section of AGENTS.md.
- Keep it true: when you change the code a doc describes, update the doc in the same PR.

These docs are for people and agents building the API. Public developer docs live in
the separate docs repo, built from `openapi/konfeaturely.yaml`.
