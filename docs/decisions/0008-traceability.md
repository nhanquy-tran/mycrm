# ADR-0008: Lifecycle traceability with stable IDs

Status: accepted (2026-12-09)

## Decision
Features, stories, requirements, ADRs, releases, deployments and change requests use the stable IDs in `docs/traceability/README.md`. `docs/product/feature-map.yml` is the single source for features and stories; GitHub issues carry the IDs as labels; OpenSpec requirement IDs appear in test names; `npm run trace` builds the matrix and fails CI on broken links.
Post-release changes always start as a CR issue.
