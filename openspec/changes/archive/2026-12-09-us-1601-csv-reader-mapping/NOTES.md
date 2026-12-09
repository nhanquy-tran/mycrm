## Summary

Implemented the pure import reading layer in `apps/api/src/capabilities/import/`: `parseCsv` (IMP-01..04), Pipedrive/HubSpot templates and `detectTemplate` (IMP-05..07), `buildMapping` (IMP-08, IMP-09) and `mapRows` (IMP-10..12). No new dependency, table or env var. Each scenario is verified by its test file in the same folder (12 tests pass).

Choices where the spec was silent: a contacts `name` is kept as-is when a `first_name` column is also mapped; `buildMapping` with neither `object` nor `template` returns `missing_required_mapping`; a row yields at most one error.

## Docs to update

None.
