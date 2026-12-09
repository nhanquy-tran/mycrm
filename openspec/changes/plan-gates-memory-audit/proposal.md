Depends on: #289
Touches: memory, workspaces, plans, apps/api/src/capabilities/memory/review.ts, apps/api/src/capabilities/audit/index.ts

# Weekly memory review needs Pro; audit export needs Team (US-1502, part 2)

## Why
US-1501 (#289) stores the plan and defines `entitlements`. This change enforces two of its limits: `weeklyMemoryReview` (Pro, Team) and `auditExport` (Team).

## What changes
- `POST /playbook/review` answers 403 `plan_limit` on Free; `runPlaybookReviewTick` records a `skipped` row with code `plan_limit` for a Free workspace (no model call).
- New `GET /audit/export?from=&to=` (admin, Team): CSV of at most 31 days, streamed, six columns, no field values or mail text. The export is itself recorded in the audit log.

## Out of scope
The autonomy limits in admission and usage display (rest of US-1502), payments, a web button for the export, filters on the export, any change to `entitlements`, `GET /audit`, or the worker's tick schedule.
