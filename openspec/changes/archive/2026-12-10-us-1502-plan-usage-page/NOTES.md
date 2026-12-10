# Notes

## Summary
- `readPlanUsage` (plans/usage.ts) reads plan, stored autonomy levels (defaults fill gaps), member count and AI spend (`readUsage` from `@mycrm/ai`); `GET /plan` (member+, 503 on any failure) is in plans/routes.ts, mounted in `app.ts` and passed in `main.ts` (reusing the ai-usage deps).
- Web: `createPlanApi`, `PlanPage` at `/settings/plan`, "Plan" header link for members and admins.
- Verified by PLN-37..48 tests; `npm run check` (259 files, 1097 tests) and `npm run build` pass. I did not run `pack-gates.sh` (the shell denied it).

Docs to update after merge: none. The feature-map and matrix rows for US-1502 are updated by the completion review.

Question for the owner, not blocking: the ADR-0005 defaults put two classes at `do_and_tell`, so a free workspace shows the class limit as reached until that rule is decided.
