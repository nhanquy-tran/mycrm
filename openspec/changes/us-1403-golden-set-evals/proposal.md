Depends on: #174, #217
Touches: safety, package.json, apps/api/tsconfig.json, apps/api/src/capabilities/memory/index.ts

Story: US-1403
Feature: F-14
Requirement IDs: SAF-20..29
Implements #219

# Golden set of 100 synthetic items and an eval runner that gates extraction quality

## Why

Extraction (#174, task `memory.extract`) can get worse without any test failing: a prompt edit or a model change shifts what is extracted. US-1403 wants a fixed set of 100 fictional emails and transcripts, scored on every change, so a drop in quality fails the check.

## What changes

- New folder `apps/api/evals/` (outside `src/`, so not a capability and not in the API bundle): `golden/*.jsonl` (100 cases), `recordings/` (recorded provider answers), `thresholds.json`, and the runner behind `npm run eval`. It sits in `apps/api` because the task under test lives there and `apps/api` already depends on `@mycrm/ai`; a runner in `packages/ai` would need an import back into the API package (a cycle).
- `loadGolden` reads and validates the golden files; `scoreFacts` computes precision and recall; `runEval` runs every case through the router and writes `results.json` in the factory gate format; `checkThresholds` compares per-task scores with the stored thresholds.
- Replay mode (default, CI): the router's fake provider answers from `recordings/`, no network, no key. Live mode (`EVAL_MODE=live`, nightly or by hand): the Anthropic provider through the router, only when `ANTHROPIC_API_KEY` is set. PR CI never runs live.
- `memory` exports the `memory.extract` task from its index so the runner scores the real declaration, not a copy.
- `apps/api/tsconfig.json` includes `evals`, so the runner and its tests are typechecked by `npm run check`; lint and Vitest already cover the folder.
- Root `package.json` gets the `eval` script.

## Build order

#174 (declares `memory.extract`), then #217 (random delimiter, with the fixture key computed on a fixed placeholder, SAF-09 of that change), then this change. The shipped recordings and thresholds are made against the prompt and rendering as they are after #217 merges.

## Out of scope

- Scoring deals and contacts: the golden cases carry `deals` and `contacts` expectations now, but no router task produces them yet; each gets a suite when its task exists.
- Injection guard logic (#217) and the agent send limit (US-1402); injection cases here only check that extraction does not obey mail text.
- Enabling the factory eval gate and workflow (`.factory/config.yml`, `.github/`): protected, see `NOTES.md`.
- Real customer data of any kind.

## Impact

New: `apps/api/evals/*` and tests. Edited: the files named in `Touches`. No migration, no dependency, no new ADR.
