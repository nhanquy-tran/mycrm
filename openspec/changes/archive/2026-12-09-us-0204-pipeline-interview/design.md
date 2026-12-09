# Design: pipeline interview

## Decisions a builder could get wrong

- **The AI only suggests.** `propose` returns names and writes nothing. The only write is `apply`, an admin's explicit call with the names they confirmed. The stored values are the person's, so ADR-0004 needs no evidence row, and ADR-0005 holds because the AI never writes (autonomy class `settings`, person-confirmed).
- **Answers are untrusted data, never kept.** The task renders the answers into the user message inside `<data>` (AIR-06); the system prompt is fixed. Blank answers (after trim) are dropped; with none left, `propose` answers 400 `answers_required` before any model call. Each answer is 1..600 characters after trimming, at most five answers, ids from the fixed list. Answers are not stored or logged; the egress row holds no content (AIR-42). Data class `workspace_settings`.
- **Model output is validated.** 3..8 names, each trimmed 1..60 characters, unique case-insensitively; anything else is `invalid_output`.
- **Apply is first-setup only and race safe.** `applyPipelineStages(client, names)` in `records` runs in the request's workspace transaction: takes `pg_advisory_xact_lock(hashtext('pipeline-stages:' || workspace_id))`, answers `stages_exist` if the workspace has any stage, otherwise inserts names with `position` 0..n-1. Two concurrent applies: one 201, one 409. The unique index `(workspace_id, lower(name))` from #58 backstops duplicate names (23505 maps to 409 `conflict`). Do not replace or delete existing stages: deleting a stage nulls its deals' `stage_id` (REC-21).
- **Apply input is validated before any query:** 2..10 names, each trimmed 1..60, unique case-insensitively; else 400 `invalid_stages`.
- **HTTP answers.** Malformed JSON or body 400; no session 401; viewer on any POST 403 (WSP-50); a member on `apply` 403 (`requireRole('admin')`); stages already exist 409 `stages_exist`; duplicate-name race 409 `conflict`; `cap_reached` 503 `{"error":"cap_reached"}`; every other `ok: false` router result (`unknown_task`, `input_invalid`, `provider_error`, `invalid_output`, `budget_unavailable`, `record_failed`, and any error added later: map with a default branch, never a 500) and any database failure 503 `{"error":"unavailable"}`. A validation problem is never 503.
- **API wiring.** `onboardingRoutes({ pool, ai })` is mounted by `createApp` only when `deps.onboarding` is given. `main.ts` builds no router today: it creates one with `createPlatformRouter({ inWorkspace, env: process.env, fetch: globalThis.fetch, encryptionKey })` from `@mycrm/ai` (the `inWorkspace` and `encryptionKey` it already has; no new dependency) and passes `{ pool, ai }`. The ONB-40 test builds the app through `createApp`.
- **The page is admin only in the web.** Members may call propose in the API, but saving needs an admin, so the page shows the form to admins only and the header link is admin only. The stage list starts empty and is editable before and after a proposal; a failed propose never blocks typing stages by hand. The page sends names as typed; the API trims and validates (ONB-42), and the page shows the 400 rules text.
- **Few shared-file edits.** The client lives in `apps/web/src/onboardingApi.ts`, not `api.ts`, so this change does not edit the file #114 and #60 change. `Root.tsx` gains one route branch and one optional `onboarding` prop; `WorkspaceHeader.tsx` one admin link. Those additive lines may need a trivial rebase after #114; no behaviour depends on the order.

## Wiring

- Forms: the answers form's "Suggest stages" calls `propose`; success fills the editable stage list, failure shows an alert (cap or unavailable) and keeps the list editable. "Save stages" calls `apply`; success shows the saved stages, 409 says the pipeline already has stages, 400 shows the list rules, 503 or a network failure says nothing was saved; the typed answers and names stay in every failure. A questions load failure shows an alert and no form.
- Navigation: `Root` mounts `PipelineInterviewPage` at `/setup/pipeline` inside the signed-in shell; a "Pipeline setup" header link, shown to admins only, reaches it. Styling uses the existing `.page`, `.button`, `.alert` and `.muted` classes.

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
- Web client `createOnboardingApi(fetch)`: `questions()`, `propose(answers)`, `apply(stages)`, each returning `{ kind: 'ok', value } | { kind: 'error', status, error }` (status 0 for a network failure); it calls the browser paths under `/api`.
- No device or extension contract.

## Failure modes

- Router errors (any `ok: false`): 503, nothing written; the page shows an alert and the person can still type stages and call `apply`.
- Web: a failed fetch is shown, never swallowed; the page never claims a save it did not get a 201 for.
- Database failure on `apply`: 503, the transaction rolls back, no stage and no audit event.
- Lock or insert failure never leaves a partial list: all names insert in one transaction.

## Alternatives

- A fixed template of stages with no AI: simpler, but the story asks for stages that match the owner's process; the proposal is optional and `apply` works without it.
- Letting the AI write the stages directly: rejected by ADR-0004 and ADR-0005 (a person confirms).
- Replacing existing stages on apply: rejected; it would null deals' stages. First setup only.

## ADR impact

Follows ADR-0004, ADR-0005, ADR-0007 (the task is defined in the API; the SDK stays in `packages/ai`), ADR-0010. No new or changed ADR. No new stored data.
