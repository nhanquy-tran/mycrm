## Purpose
Plans decide what a workspace may use; this change adds the in-session plan read used by the review and the audit export.

## ADDED Requirements

### Requirement: PLN-33 The plan can be read inside the caller's workspace session
`plans/index.ts` SHALL export `getWorkspacePlanWith(client)`, which reads the plan through the caller's workspace-scoped `PoolClient` and maps it through `parsePlan`; `getWorkspacePlan` MUST call it, so the plan goes through `parsePlan` in one place, and it MUST throw when the read fails.

#### Scenario: PLN-33 the client form reads inside the caller's transaction
- **GIVEN** a Pro workspace A and a workspace B on Team, and a workspace-scoped client for A inside an open transaction
- **WHEN** `getWorkspacePlanWith` is called with that client, and again with a client whose query fails
- **THEN** the first returns `pro` without opening another connection or transaction and never B's plan, and the second throws
(test: `apps/api/src/capabilities/plans/plans.db.test.ts`)
