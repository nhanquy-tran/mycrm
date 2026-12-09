Story: US-1304
Feature: F-13
Implements #16
Depends on: #12, #15, #2, #7, #10
Touches: ai-router, packages/ai, packages/db/migrations, apps/api/src/capabilities/ai-egress, apps/api/src/app.ts, apps/api/src/main.ts, packages/shared/src/index.ts

# Egress log row for every model call

## Why

US-1304: an admin wants a log of what data each AI task sent where, to answer privacy questions. ADR-0007: the router writes an egress log row per call. The row says what left and where, never the content.

## What changes

- Migration `NNNN_ai_egress_log.sql`: table `ai_egress_log` (owner: `egress`), RLS forced, no delete for the app role, and only the outcome columns updatable.
- `packages/ai/src/egress/`: a router call recorder (`createEgressRecorder`). `start` inserts the row before any byte leaves (task, provider, endpoint host, model, tier, data classes, purpose, autonomy class, actor, time). `finish` sets the outcome, tokens and cost. If the insert fails, the router does not call the provider (#12).
- The row never holds prompt, input, output, error text or anything from the message; a database test checks that a distinctive input string appears in no column.
- Admin API (`apps/api/src/capabilities/ai-egress/`): `GET /api/ai/egress` with date range and task filter, newest first, keyset pagination of at most 100 rows, wired into the running API in `apps/api/src/main.ts`.
- The table carries the ADR-0010 audit trigger (#10); the recorder names its actor (`system` for jobs, the user when the run has one).
- Retention: 13 months (stated; the purge job is a follow-up item).

## Out of scope

- A web page for the log (follow-up once the web shell has a settings area).
- The purge job; export to CSV.
- Logging calls that never reached a provider (unknown task, invalid input, cap reached): no data left, so no row.

## Impact

- New: `packages/db/migrations/NNNN_ai_egress_log.sql`, `packages/ai/src/egress/`, `apps/api/src/capabilities/ai-egress/`.
- Changed: `packages/ai/src/index.ts`, `apps/api/src/app.ts` (mount route), `apps/api/src/main.ts` (one deps line), `packages/ai/src/platform.ts` (one recorder line; file created by #15).
- No new environment variable.
