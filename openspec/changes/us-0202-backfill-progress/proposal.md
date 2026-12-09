Depends on: #72
Touches: onboarding, packages/shared/src/index.ts, packages/db/migrations, apps/worker/src/main.ts, apps/api/package.json, apps/api/src/app.ts

Story: US-0202
Feature: F-02
Implements #77

# Backfill the last 90 days with a live progress view

## Why

US-0202: after connecting, the owner sees progress while the last 90 days of mail are read, knows it is working and how long it takes. The continuous sync (#72) reads only mail that arrives after connecting; this change adds the one-off backfill of the 90 days before, and the progress the view reads.

## What changes

- Migration `NNNN_onboarding_backfill.sql`: `onboarding_backfills`, one job per workspace, user and account, with a fixed 90-day window start, the Gmail page token, a processed counter, an estimate and a status.
- `startBackfill` and `backfillRoutes`: `POST /onboarding/backfill` creates the job (idempotent) for the caller's active Google connection; `GET /onboarding/backfill` returns `BackfillProgress` (status, processed, estimate, percent, seconds remaining).
- `runBackfillTick`: for each connected account, pages the Gmail list for `after:<window start>`, enqueues each message held through the capture queue, and checkpoints the page token and counter in one guarded update; resumable after any failure.
- `backfillProgress`: pure function turning a row into the view, with a derived `stalled` flag.
- The worker calls `runBackfillTick` on its tick.

## Out of scope

- The progress page itself (web): the view polls `GET /onboarding/backfill`; a follow-up issue adds the page.
- Calendar backfill (events before connecting), Microsoft 365 and IMAP.
- Early value within 15 minutes (US-0203) and anything that turns mail into records.
- Re-running a backfill, changing the 90-day window, cancelling a backfill.
