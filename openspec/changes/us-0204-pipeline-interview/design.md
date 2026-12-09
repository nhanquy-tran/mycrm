# Design: pipeline interview

## Decisions a builder could get wrong

- **The AI only suggests.** `propose` returns names and writes nothing. The only write is `apply`, an admin's explicit call with the names they confirmed. The stored values are the person's, so ADR-0004 needs no evidence row, and ADR-0005 holds because the AI never writes (autonomy class `settings`, person-confirmed).
- **Answers are untrusted data, never kept.** The task renders the answers into the user message inside `<data>` (AIR-06); the system prompt is fixed. Blank answers (after trim) are dropped; with none left, `propose` answers 400 `answers_required` before any model call. Each answer is 1..600 characters after trimming, at most five answers, ids from the fixed list. Answers are not stored or logged; the egress row holds no content (AIR-42). Data class `workspace_settings`.
- **Model output is validated.** 3..8 names, each trimmed 1..60 characters, unique case-insensitively; anything else is `invalid_output`.
- **Apply is first-setup only and race safe.** `applyPipelineStages(client, names)` in `records` runs in the request's workspace transaction: takes `pg_advisory_xact_lock(hashtext('pipeline-stages:' || workspace_id))`, answers `stages_exist` if the workspace has any stage, otherwise inserts names with `position` 0..n-1. Two concurrent applies: one 201, one 409. The unique index `(workspace_id, lower(name))` from #58 backstops duplicate names (23505 maps to 409 `conflict`). Do not replace or delete existing stages: deleting a stage nulls its deals' `stage_id` (REC-21).
- **Apply input is validated before any query:** 2..10 names, each trimmed 1..60, unique case-insensitively; else 400 `invalid_stages`.
- **HTTP answers.** Malformed JSON or body 400; no session 401; viewer on any POST 403 (WSP-50); a member on `apply` 403 (`requireRole('admin')`); stages already exist 409 `stages_exist`; duplicate-name race 409 `conflict`; `cap_reached` 503 `{"error":"cap_reached"}`; provider, invalid output, budget or recorder failure or any database failure 503 `{"error":"unavailable"}`. A validation problem is never 503.
- **Wiring.** `onboardingRoutes({ pool, ai })` is mounted by `createApp` only when `deps.onboarding` is given, and `main.ts` passes the platform router; a test builds the app through `createApp`.

## Data model

None. No table or column is added: stages are rows of `pipeline_stages` (#58: tenant column `workspace_id`, forced RLS, `mycrm_app`, audit trigger, owner `records`). Only `records` writes them, through `applyPipelineStages`. No retention change; the answers are not stored.

## Access

- Read: `GET` questions needs a session (viewer or above); no row is read. `propose` reads no stored data.
- Write: `apply` is admin only; RLS and the audit trigger (actor kind `person`, the caller's user id) cover the insert.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in the `pipeline_stages` policies; the "any stages yet" check runs under it, so another workspace's stages never block this one.
- Volume: at most 10 rows inserted per call; the check is `exists`, no list read.
- Access columns: `workspace_id` comes from the session context, never the body.

## Contracts

- HTTP (browser paths; proxy strips `/api`): `GET /onboarding/pipeline-interview` → `{ questions: [{ id, text }] }`; `POST .../propose` `{ answers: [{ questionId, text }] }` → `{ stages: string[] }`; `POST .../apply` `{ stages: string[] }` → 201 `{ stages: PipelineStageView[] }` (type from #58).
- `applyPipelineStages` result: `{ ok: true, stages } | { ok: false, reason: 'stages_exist' }`.
- No device or extension contract.

## Failure modes

- Router errors (`cap_reached`, `provider_error`, `invalid_output`, `budget_unavailable`, `record_failed`): 503, nothing written; the person can still type stages and call `apply`.
- Database failure on `apply`: 503, the transaction rolls back, no stage and no audit event.
- Lock or insert failure never leaves a partial list: all names insert in one transaction.

## Alternatives

- A fixed template of stages with no AI: simpler, but the story asks for stages that match the owner's process; the proposal is optional and `apply` works without it.
- Letting the AI write the stages directly: rejected by ADR-0004 and ADR-0005 (a person confirms).
- Replacing existing stages on apply: rejected; it would null deals' stages. First setup only.

## ADR impact

Follows ADR-0004, ADR-0005, ADR-0007 (the task is defined in the API; the SDK stays in `packages/ai`), ADR-0010. No new or changed ADR. No new stored data.
