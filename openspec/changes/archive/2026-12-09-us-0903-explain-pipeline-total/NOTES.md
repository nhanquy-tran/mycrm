## Follow-ups

- The "Explain this number" button on the pipeline kanban is a web change (`.tsx`, Wiring) that needs #61's page and this route; open it as its own issue after this merges. This issue's Touches names the ask capability only.

## Summary

- `records/total.ts`: `listTotalDeals` (stage check, SQL sum/count, top 50 by amount; `deals.amount` is qualified in `order by` so it sorts as numeric, not as the text alias).
- `ask/explain.ts`: `explain-total` task and `explainTotal` (admit `read`, list, router, citation check); `POST /ask/explain-total` in `ask/routes.ts`; exports in `ask/index.ts`.
- Verified by `explain.db.test.ts` (ASK-20, 21), `explain.test.ts` (ASK-22..24, 29) and `explain-routes.test.ts` (ASK-25..28). `npm run check` and `npm run build` pass.

## Docs to update

- `docs/product/feature-map.yml`: set US-0903 status after the build (the completion review adds it).
