## Docs to update

- `docs/product/feature-map.yml`: set US-1102 status after the build (the completion review adds it).

## Summary

- `records/brief-signals.ts`: `listBriefSignals` selects candidate deals in SQL (stale, overdue task, or stale record activity), ranked by SQL-known reasons, capped at 200 (`truncated` via a 201st row), plus up to 50 open tasks due before the end of today (UTC).
- `briefs/risk.ts`: `evaluateRisk` (BRF-02..05). `briefs/explain.ts`: `explain-risk` task (small, `read`, `crm_record`), citation check, rules sentence fallback (BRF-06/07). `briefs/routes.ts`: `GET /briefs/today`; mail and meeting reads (limit 1, 8 in flight) only for stale-record deals with a contact email; any read failure answers 503 (BRF-08). Mounted in `app.ts` and `main.ts`.
- Verified: `npx vitest run apps/api/src/capabilities/briefs` (12 tests, db tests included), `npm run check` and `npm run build` pass.
- Not run: `module-check.mjs` and `pack-gates.sh` (the shell asked for approval). Imports go only through capability `index.ts` files and no table is added.
