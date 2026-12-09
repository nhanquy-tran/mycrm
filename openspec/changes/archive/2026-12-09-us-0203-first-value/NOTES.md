# Notes

## Summary
- `records/firstValue.ts`: `listFirstValue` (one SQL per list, limit 10, active = updated in last 90 days).
- `onboarding/firstValue.ts`: `GET /onboarding/first-value` (401 / 404 `not_connected` / 503 `unavailable`), mounted in `app.ts` with the existing onboarding deps (so `main.ts` needed no change).
- Web: `createFirstValueApi`, `FirstValuePanel` (self-scheduled 5 s poll loop), rendered by `ConnectionsPage` under `BackfillPanel`; `Root.tsx` passes the client.
- Verified: ONB-30..35, 39 by the `.db.test.ts` files against Postgres; ONB-36..39 by `FirstValuePanel.test.tsx`. `npm run check` and `npm run build` pass.

## Docs to update
- None.
