Story: US-1301
Feature: F-13
Implements #12
Depends on: none
Touches: ai-router, packages/ai, eslint.config.js, package-lock.json

# AI router core: one `ai.run(task, input)` for every model call

## Why

ADR-0007 says every model call goes through one router so that tier choice, output checks, cost and egress are decided in one place. Nothing in the repo calls a model yet; this change builds the router before any feature needs it, so no feature can grow its own model call (US-1301).

## What changes

- New workspace package `packages/ai` (`@mycrm/ai`). Other code imports only its root index.
- `packages/ai/src/router/`: the task registry (`defineTask`), the runner (`createAiRouter` with `ai.run(task, input, ctx)`), plain TypeScript output validators, and a recorded fake provider (`createFakeProvider`) for tests.
- Each task declares once: name, tier (`small`, `mid`, `large`), essential flag, autonomy class (ADR-0005), egress description (data classes and purpose), input and output validators, and its fixed system prompt.
- Three ports the router calls on every run, each required when the router is built: a provider resolver (`ModelProvider` per workspace), a budget gate (`BudgetGate`) and call recorders (`CallRecorder`). #13 to #16 supply the real ones; tests use in-memory ones.
- Fail closed: an unknown task, invalid input, provider error, invalid output, a denied budget or a failed recorder returns an error result and never output.
- An ESLint rule: no model SDK import (`@anthropic-ai/sdk`, `openai`, `ollama`) and no model API host literal outside `packages/ai`.

## Out of scope

- Real providers (#13 Anthropic, #14 OpenAI-compatible and Ollama).
- Cost metering and the monthly cap (#15); the egress log table (#16).
- Batch API for backfills, streaming, tool use, embeddings.
- Admission checks for what a task's output may do (ADR-0005 admission function, later wave). The router only records the autonomy class.
- A script that records fixtures from a live provider.

## Impact

- New: `packages/ai/` (package.json, tsconfig.json, vitest.config.ts, src/index.ts, src/router/*).
- Changed: `eslint.config.js` (restricted imports and host literals), `package-lock.json` (workspace link only, no new third-party dependency).
- No migration, no environment variable.
