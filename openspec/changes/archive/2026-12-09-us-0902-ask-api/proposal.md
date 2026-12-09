Depends on: #173, #63, #166
Touches: ask, records, capture, packages/shared/src/index.ts, apps/api/src/app.ts, apps/api/src/main.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/capture/index.ts, apps/api/src/capabilities/memory/index.ts

Story: US-0902
Feature: F-09
Implements #181
Requirement IDs: ASK-01..09

# Ask API: plain-words questions answered with citations

## Why

US-0902: a member asks a question and every answer names the notes, records, facts or mail it used, so it can be trusted. An answer whose citations cannot be checked is not shown.

## What changes

- New capability `ask` with `POST /ask` (`askRoutes`), body `{question}`, returning `AskAnswerView`: `{status: "answered" | "refused", answer, citations[]}`.
- `retrieve` runs Postgres full-text search (no embeddings) over records, facts, notes and released mail of the workspace through three exports of the owners: `searchRecords` (records: contacts, companies, deals, notes), `searchFacts` (memory), `searchReleasedMail` (capture). Each returns at most 8 hits; `retrieve` keeps the best 12 overall. Facts are active facts only; mail is released mail from senders not excluded by the workspace's capture exclusion rules.
- `answerQuestion` first admits the read through the admission function of the decisions change (#166), `admit` with class `read` for the AI acting for the member; anything but `run` stops before any search or model call.
- `answerQuestion` sends the hits to the router (`askQuestion` task, mid tier) and accepts the answer only if every citation is in the retrieved set and there is at least one; otherwise it refuses.
- `AskAnswerView` in `packages/shared/src/index.ts`; route mounted in `app.ts`, router passed in `main.ts`.

## Out of scope

- Embeddings, semantic search, a search index or migration, chat history, streaming, a web page, "explain this number" (US-0903).
- Writing anything: the route is read-only; no stored answers.
