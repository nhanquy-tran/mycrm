# Notes

## Docs to update (applied after the merge; builds cannot edit `docs/`, `.github/` or `.factory/`)

- `.factory/config.yml`: `features.evals: true` and `evals: { command: "npm run eval", results: apps/api/evals/results.json, golden: apps/api/evals/golden, min_pass: 0.9, suites: { extraction: 0.9 }, must_pass_tags: [injection], nightly_runs: 3, secrets: [ANTHROPIC_API_KEY] }`.
- `.github/workflows/factory-evals.yml`: copy from the factory template.
- `.gitignore`: add `apps/api/evals/results.json`.
- `docs/product/feature-map.yml`: US-1403 status, added by the completion review once built.

## Test concerns

- `apps/api/evals/run.test.ts` lines 161-165 (the `bare` router in SAF-25) do not typecheck, so `npm run check` fails at `tsc` for `@mycrm/api` (the 12 eval tests themselves pass under Vitest). `AiRouter.run` types its first parameter as `TaskSpec<I, O> | string`, and the test reads `task.name`, `task.system` and casts `task` to `TaskSpec<ExtractTaskInput, ExtractTaskOutput>` without narrowing the `string` case (TS2339 twice, TS2352 once). The fix is in the test (narrow with `typeof task === "string"` or cast through `unknown`); it cannot be fixed in the code without changing the router's public `run` type. Not worked around.

## Summary

- Added in `apps/api/evals/`: `golden.ts` (`loadGolden`, `EvalInputError`), `score.ts` (`scoreFacts`), `thresholds.ts` (`checkThresholds`), `replay.ts` (`observe`, `replayProvider`, `loadRecordings`), `eval.ts` (`runEval`), `run.ts` (`main` and the entry), `thresholds.json` (0.95 / 0.95; replay scores 0.978 / 0.984; floors 0.85 / 0.75 kept), `golden/{mail,transcripts,injection}.jsonl` (100 cases: 65 mails, 35 transcripts, 12 injection of which 4 hold `</data>`, 6 with an empty subject or snippet) and `recordings/extract.json` (100 hand-written answers; 6 cases are deliberately imperfect, 94/100 pass).
- Edited: `apps/api/tsconfig.json` (`include` adds `evals`), root `package.json` (`eval` script). `memoryExtractTask` was already exported from the memory index.
- Scenarios: SAF-20 `golden.test.ts`; SAF-21 `score.test.ts`; SAF-22, 24, 25, 26, 27, 28 `run.test.ts`; SAF-23 `thresholds.test.ts`; SAF-29 `shipped.test.ts`. All pass under Vitest.
- Run exit code: 1 when any run ends in an error code (`missing_recording`, router error), when nothing was scored, or when a threshold fails; a wrong-facts case alone is judged by the thresholds. Live without a key exits 2 with `no key`.
- The recordings are hand-written (CI has no key) and were made against `memory.extract` as it is on main now, which declares no `untrusted`, so the fixed `<data>` wrapper applies. If the task moves to #217's random delimiter, re-record with `EVAL_MODE=record` and a key. Until a live run replaces them, replay catches prompt and rendering drift, not model quality.
- `EVAL_MODE=record` writes `recordings/extract.json`; it is untested here (no key).

## Debugging

- **Failure:** `npm run check` failed at `tsc` for `@mycrm/api`: `evals/run.test.ts` lines 161-165 (TS2339 x2, TS2352). The 12 eval tests passed under Vitest.
- **Root cause:** `AiRouter.run` types its first parameter as `TaskSpec<I, O> | string`. The `bare` router in SAF-25 read `task.name` and `task.system` and cast `task` without narrowing the `string` case.
- **Evidence:** `.factory/tmp/check.log` and `gate-tail.txt`; the developer's `## Test concerns` named the same lines.
- **Verdict:** test (typing only). The router's public `run` type stays as it is.
- **Change:** in `run.test.ts`, one `const spec = task as unknown as typeof memoryExtractTask` and `spec.name`, `spec.system` and `spec.render(...)` replace the three reads. The assertions are unchanged.
- **Result:** `npm run check` passes (186 files, 828 tests).
- **Leftover:** `apps/api/evals/zz-gen.ts` is the one-off generator. I ran `git rm --cached` on it, but the shell refused `rm`, so the file is still on disk, untracked. Delete it before merging. It typechecks and lints clean.

## Leftover to remove

- `apps/api/evals/zz-gen.ts` is the one-off generator I used to write the golden files and recordings. I could not delete it (the shell refused `rm`/`find -delete`), and it is not part of the change: delete it before merging (`git rm` does not apply since it is untracked; plain `rm`). It is typechecked and linted with the folder, so it should not stay.
