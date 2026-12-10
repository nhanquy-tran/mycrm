# Decisions

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-stack-typescript-postgres.md) | TypeScript end to end on Postgres; Docker Compose | accepted |
| [0002](0002-licence-bsl.md) | Business Source License 1.1 | accepted |
| [0003](0003-clean-room.md) | Clean-room build: no competitor code | accepted |
| [0004](0004-evidence-ledger.md) | Every AI-written value carries evidence; people win | accepted (amended 2026-12-10, #287, #314) |
| [0005](0005-autonomy-levels.md) | Autonomy levels per action class; one admission function | accepted |
| [0006](0006-memory-bitemporal.md) | Living memory is bi-temporal and append-only | accepted |
| [0007](0007-ai-router.md) | One AI router for every model call | accepted |
| [0008](0008-traceability.md) | Lifecycle traceability with stable IDs | accepted |
| [0009](0009-secrets-at-rest.md) | Third-party credentials encrypted at rest with a key outside the database | accepted (amendment accepted 2026-12-10, #298) |
| [0010](0010-append-only-audit-log.md) | Append-only audit log of every write, by person, agent or system | accepted |
| [0011](0011-agent-tokens.md) | Agent tokens: shown once, keyed hash, capped by the owner | accepted |
| [0012](0012-outbound-mail.md) | Outbound mail: owner-approved, sent from an outbox after commit, contacts only | accepted |
| [0013](0013-transcripts.md) | Uploaded transcripts: workspace-only, untrusted text, quotes and summaries deleted with them | accepted |
| [0014](0014-import-preview-retention.md) | Import preview rows are kept 24 hours, then purged | accepted |
| [0015](0015-imported-values.md) | Imported values: source kind import, people win, undo data, 30-day retention | accepted |
| [0016](0016-end-to-end-tests.md) | End-to-end tests: Playwright journeys against the Compose stack, seeded sign-in, no test backdoors | proposed |
