Depends on: #174
Touches: safety, package.json, apps/api/package.json, apps/api/src/capabilities/memory/index.ts

Story: US-1403
Feature: F-14
Requirement IDs: SAF-20..29
Implements #219

# Golden set of 100 synthetic items and an eval runner that gates extraction quality

## Why

Extraction (#174, task `memory.extract`) can get worse without any test failing: a prompt edit or a model change shifts what is extracted. US-1403 wants a fixed set of 100 fictional emails and transcripts, scored on every change, so a drop in quality fails the check.

## What changes

- New folder `packages/ai/evals/` (outside `src/`, so not a capability): `golden/*.jsonl` (100 cases), `recordings/` (recorded provider answers), `thresholds.json`, and the runner behind `npm run eval`.
- `loadGolden` reads and validates the golden files; `scoreFacts` computes precision and recall; `runEval` runs every case through the router and writes `results.json` in the factory gate format; `checkThresholds` compares per-task scores with the stored thresholds.
- Replay mode (default, CI): the router's fake provider answers from `recordings/`, no network, no key. Live mode (`EVAL_MODE=live`, nightly or by hand): the Anthropic provider through the router, only when `ANTHROPIC_API_KEY` is set.
- `memory` exports the `memory.extract` task so the runner scores the real declaration, not a copy.
- Root `package.json` gets the `eval` script.

## Out of scope

- Scoring deals and contacts: the golden cases carry `deals` and `contacts` expectations now, but no router task produces them yet; each gets a suite when its task exists.
- Injection guard logic (#217) and the agent send limit (US-1402); injection cases here only check that extraction does not obey mail text.
- Enabling the factory eval gate and workflow (`.factory/config.yml`, `.github/`): protected, see `NOTES.md`.
- Real customer data of any kind.

## Impact

New: `packages/ai/evals/*` and tests. Edited: the files named in `Touches`. No migration, no dependency, no new ADR.
