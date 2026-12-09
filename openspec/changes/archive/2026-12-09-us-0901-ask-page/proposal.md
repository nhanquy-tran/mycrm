Depends on: #181
Touches: ask, apps/web/src/api.ts, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx

Story: US-0901
Feature: F-09
Implements #182
Requirement IDs: ASK-10..19

# Ask page with cited sources linked to records

## Why

US-0901: a member types a question in plain words and reads an answer whose numbered sources open the record it came from. The Ask API (#181) already answers with citations; this change is the page for it.

## What changes

- `createAskApi` in `apps/web/src/api.ts`: `ask(question)` calls `POST /api/ask` and maps the answers to an `AskResult`.
- `AskPage` at `/ask`: question box, Ask button, answer, numbered sources. Citation kinds `contact`, `company` and `deal` link to `/contacts/:id`, `/companies/:id` and `/deals/:id` (`citationHref`); kinds with no page (`note`, `fact`, `mail`) show the title as plain text with a kind label.
- States: nothing asked yet, loading, answered, refused, and one error message per failure.
- `Root.tsx` route `/ask`; `WorkspaceHeader.tsx` "Ask" link for every role.

## Out of scope

- Pages for notes, facts or mail (a source of those kinds is not a link until such pages exist), chat history, streaming, saved answers, "explain this number" (US-0903), any API change.
