# Docs to update

- `docs/platform-notes.md`: add "`POST /mcp` is a public route for the session middleware; it authenticates only with an agent-token bearer. A request with an `Origin` header other than the origin of `PUBLIC_URL` is 403; `PUBLIC_URL` is empty by default, so every browser-origin request is 403 until it is set."
- `docs/architecture.md`: add one line that the MCP server is stateless JSON over streamable HTTP in `agent-surface`.

## Test concerns

- `apps/api/src/capabilities/agent-surface/mcp-tools.db.test.ts`, "AGT-16 a token cannot approve its own proposal": the `addMessage` fixture inserts a `released` capture item without `kind = 'business'`. Migrations 0016/0017 (`capture_items_release_needs_business`) reject that row, so the test fails in its setup before it reaches any code under test. Fix: the fixture needs `kind = 'business'` when the status is `released`. The code (`capture/source.ts`, `propose_change`) was not changed to work around it.
- `apps/api/src/capabilities/workspaces/roles.test.ts`, "WSP-54 the allowlist holds exactly the reviewed routes": it pins `PUBLIC_ROUTES` to five routes. This change's design requires `POST /mcp` and `GET /mcp` in that list, so the test must expect them. Resolved: the expected list now includes both routes (Debugging 2).

## Summary

- `agent-surface/mcp.ts`: stateless JSON-RPC over `POST /mcp` (Origin check, bearer sign-in through `authenticateAgentToken`, `initialize`, `ping`, `tools/list`, `tools/call`, 202 for notifications, 405 for GET). Six tools; each admits through `admit` with the token actor first (`ask` in its own short transaction, then `answerQuestion`). Mounted in `app.ts` (already wired) and `main.ts`.
- New exports only: `records.getRecord`/`hasSource`, `capture.hasSource`, `evidence.listFieldEvidence`, `decisions.rejectProposal` (the inbox reject now calls it).
- `roles.ts`: `POST /mcp` and `GET /mcp` are public to the session middleware.
- `propose_change` has no quote argument, so the proposal's evidence quote is its summary; the evidence source row is checked to exist in the workspace.
- Verification: `mcp.test.ts` (AGT-10, 11, 14, 18) passes. `mcp-tools.db.test.ts` passes against Postgres except the AGT-16 fixture problem above. `npm run check` has exactly two failures, both listed under Test concerns.

## Debugging

1. **AGT-16 a token cannot approve its own proposal** — verdict: test.
   - Root cause: the `addMessage` fixture inserted a `released` capture item with `kind` null. Migrations 0016/0017 add `capture_items_release_needs_business` (`status <> 'released' or kind is not distinct from 'business'`), so the setup insert failed before any code under test ran.
   - Evidence: `green.log` shows the constraint violated at `mcp-tools.db.test.ts:32`; the failing row had status `released`, kind null.
   - Change: `mcp-tools.db.test.ts` `addMessage` now also sets `kind = 'business'` when the status is `released`. No assertion touched.
2. **WSP-54 the allowlist holds exactly the reviewed routes** — verdict: test.
   - Root cause: the test pinned `PUBLIC_ROUTES` to five routes. The change's design and tasks require `POST /mcp` and `GET /mcp` to be public (bearer-only auth, cookies ignored).
   - Evidence: `design.md`, `proposal.md`, `tasks.md`; the received list differs only by those two routes.
   - Change: `roles.test.ts` expected list now includes `POST /mcp` and `GET /mcp`.
   - Follow-up: the WSP-54 scenario in `openspec/specs/workspaces/spec.md` should list the two routes when the change is archived.

`npm run check`: typecheck, lint and all 850 tests pass.
