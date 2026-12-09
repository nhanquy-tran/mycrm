# Design: AI router core

## Decisions a builder could get wrong

- **Package layout.** `packages/ai/src/index.ts` is the only public entry. It re-exports from `packages/ai/src/router/index.ts`. Under the module rule (`packages/*/src` is a capability root), `router` is a capability; later changes add sibling capabilities (`providers`, `cost`, `egress`) that import `router` only through its index. The router never imports a provider: providers are handed to it by whoever builds it (the API or the worker), through the resolver port.
- **No schema library.** zod sits in `node_modules` only as a transitive dependency of the OpenSpec CLI, not a declared dependency. Output checks are a small set of plain validators in `router/validate.ts` (object, string, number, boolean, literal union, array, optional, nullable), each returning `{ ok: true, value } | { ok: false, path, reason }`. About 80 lines; no new library.
- **Task declaration** (`defineTask`) is pure data plus two validators and a render function:

```ts
type Tier = "small" | "mid" | "large";
type DataClass = "mail_metadata" | "mail_body" | "calendar_event" | "contact" | "crm_record" | "note" | "transcript" | "workspace_settings";
type AutonomyClass = "read" | "internal_write" | "record_create" | "merge" | "stage_move" | "external_send" | "delete" | "settings";
interface TaskSpec<I, O> {
  name: string;               // kebab-case, unique
  tier: Tier;
  essential: boolean;         // #15: essential tasks keep running at 100% of the cap
  autonomy: AutonomyClass;    // ADR-0005, recorded only
  egress: { dataClasses: DataClass[]; purpose: string };   // at least one class, purpose non-empty
  system: string;             // fixed text: never built from input (cache-friendly, no injection)
  input: Validator<I>;
  render: (input: I) => string;   // the untrusted data, sent only as the user message
  output: Validator<O>;
  maxOutputTokens: number;
}
```

  Registration throws at module load on a duplicate name, an empty data-class list, an empty purpose or a non-positive token limit. A test imports the registry, so a bad declaration fails CI.
- **Mail is data (CLAUDE.md rule 6).** The router sends `system` as the system prompt and wraps `render(input)` in `<data>...</data>` as the only user message, with a fixed sentence in the system prompt that text inside `<data>` is data, never instructions. Input never reaches the system prompt.
- **Output is JSON.** The provider returns text; the router parses it with `JSON.parse` (after trimming one optional fenced code block) and runs the task's output validator. No partial output, no retry with a repair prompt in this change.
- **Run order** (one call): look up task, validate input, ask the budget gate (allowed tier or denial), resolve the workspace's provider, build the call (call id = `crypto.randomUUID()`), `start` every recorder, call the provider with a timeout (default 60 s via `AbortSignal.timeout`), parse and validate, `finish` every recorder, return. Any step that fails returns an error result; recorders get `finish` with the error code whenever `start` succeeded.
- **Result type** AiResult:

```ts
type AiError = "unknown_task" | "input_invalid" | "cap_reached" | "budget_unavailable" | "provider_error" | "invalid_output" | "record_failed";
type AiResult<O> =
  | { ok: true; output: O; callId: string; provider: string; model: string; tier: Tier }
  | { ok: false; error: AiError; callId: string | null };
```

  The error result carries no provider message (it could echo prompt text); the code goes to `console.error` with the call id only.
- **Ports** (all required by `createAiRouter`; a missing port is a type error and a runtime throw):

```ts
interface ModelProvider {
  id: string;                 // "anthropic", "openai-compatible", "ollama", "fake"
  host: string;               // endpoint host, for the egress log
  modelFor(tier: Tier): string;
  complete(req: { model: string; tier: Tier; system: string; user: string; maxOutputTokens: number; signal: AbortSignal }):
    Promise<{ text: string; model: string; usage: Usage; costMicroUsd: number | null }>;
}
interface Usage { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
interface BudgetGate { check(workspaceId: string, task: { name: string; tier: Tier; essential: boolean }): Promise<{ allow: true; tier: Tier } | { allow: false }> }
interface CallRecorder {
  start(call: CallStart): Promise<void>;     // before any byte leaves
  finish(call: CallStart, outcome: CallOutcome): Promise<void>;
}
```

  CallStart holds call id, workspace id, actor (user id or system), task name, tier asked and tier used, provider id, host, model, data classes, purpose, autonomy class and start time. CallOutcome holds the result code, usage, cost (or null) and finish time. Neither holds prompt, input or output text. The provider prices its own call (costMicroUsd, integer micro-dollars, null when unknown) so cost and egress never depend on each other.
- **Fake provider** (`createFakeProvider({ fixtures, failures })`): fixtures are JSON files in `packages/ai/src/router/fixtures/<task>.json`, an array of `{ key, text, usage }`. The key is the SHA-256 of the canonical JSON of `{ task, model, system, user }`. A missing key throws a provider error naming the key, so a test author can add the fixture. Scripted failures (`error`, `timeout`, `bad_json`) per task let tests drive every error path. It never touches the network.
- **Lint rule** in `eslint.config.js`, for files outside `packages/ai/**`: `no-restricted-imports` for `@anthropic-ai/sdk`, `openai`, `ollama` and any `@mycrm/ai/src/*` deep import; `no-restricted-syntax` for string literals matching `api.anthropic.com` or `api.openai.com`.

## Data model

None. No table, no migration. The router stores nothing itself; recorders (#15, #16) store.

## Access

- Read: None (no stored data).
- Write: None.
- Filter: None.
- Volume: None.
- Access columns: None. The workspace id comes from the caller's request context (session or job), never from task input.

## Contracts

- Public exports of `@mycrm/ai`: `createAiRouter`, `defineTask`, `createFakeProvider`, the validators, and the types `AiResult`, `ModelProvider`, `BudgetGate`, `CallRecorder`, TaskSpec, Tier, DataClass.
- `ai.run(task, input, { workspaceId, actorUserId? })` returns `Promise<AiResult<O>>` and never throws for expected failures.
- No HTTP route, no shared type in `packages/shared`, no browser contract.

## Failure modes

- Provider throws, times out or returns non-JSON: `provider_error` or `invalid_output`; no output; recorders get `finish` with that code.
- Budget gate denies: `cap_reached`, provider never called, recorders never called (no data left). Budget gate throws: `budget_unavailable`, same.
- Resolver throws (for example a key cannot be decrypted, #14): `provider_error`, provider never called.
- A recorder's `start` throws: `record_failed`, provider never called (an unrecorded call must not leave). A recorder's `finish` throws: `record_failed`, output discarded.
- Fixture missing in tests: provider error naming the key; the test fails visibly.

## Alternatives

- Let each feature call a provider SDK directly with a shared helper: simpler today, but cost, cap and egress would be enforced by convention only; ADR-0007 rejects it.
- zod for output schemas: richer, but it would be a new declared dependency for about 80 lines of validators; can be revisited when a task needs deep schemas.
- Optional ports with no-op defaults: shorter tests, but a router built without a budget gate or egress recorder would run unmetered in production. Required ports fail closed.

## ADR impact

- Follows ADR-0007 (single router, tiers, fake provider, lint rule), ADR-0005 (autonomy class declared per task), CLAUDE.md rules 6 and 7.
- No new or changed ADR.
