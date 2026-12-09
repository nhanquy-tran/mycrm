Depends on: #72, #116
Touches: onboarding, packages/shared/src/index.ts, packages/db/migrations, apps/worker/src/main.ts, apps/api/package.json, apps/api/src/app.ts, apps/api/src/main.ts, apps/web

Story: US-0202
Feature: F-02
Implements #77

# Backfill the last 90 days with a live progress view

## Why

US-0202: after connecting, the owner sees progress while the last 90 days of mail are read, knows it is working and how long it takes. The continuous sync (#72) reads only mail that arrives after connecting; this change adds the one-off backfill of the 90 days before, starts it when Google is connected, and shows its progress on the connections page (#116) the connect flow returns to.

## What changes

- Migration `NNNN_onboarding_backfill.sql`: `onboarding_backfills`, one job per Google connection (deleted with it, reset when the connection switches to another account), with a fixed 90-day window start, the Gmail page token, a processed counter, an estimate and a status.
- `startBackfill` and `backfillRoutes`: `POST /onboarding/backfill` creates the job (idempotent) for the caller's active Google connection; `GET /onboarding/backfill` returns `BackfillProgress` (status, processed, estimate, percent, seconds remaining, stalled).
- Trigger: a successful Google connect callback calls `startBackfill` through an injected `afterConnect` hook (connections cannot import onboarding); the progress panel also starts it on open, so a failed hook is recovered.
- `BackfillPanel`, rendered inside #116's connections page at `/settings/connections` (where the callback redirects): starts or reads the job, polls `GET /onboarding/backfill`, shows percent, an approximate time left and a stalled notice, and renders nothing when there is no active connection (the page already offers Connect).
- `runBackfillTick`: for each connected account, pages the Gmail list for `after:<window start>`, enqueues each message held through the capture queue, and checkpoints the page token and counter in one guarded update; resumable after any failure.
- `backfillProgress`: pure function turning a row into the view, with a derived stalled flag.
- The worker calls `runBackfillTick` on its tick.

## Out of scope

- Calendar backfill (events before connecting), Microsoft 365 and IMAP.
- Early value within 15 minutes (US-0203) and anything that turns mail into records.
- Re-running a backfill for the same connection and account, changing the 90-day window, cancelling a backfill.
- The connections settings page itself (route, list, connect, disconnect, callback banner): #116, which builds first; this change only adds the panel to it.
