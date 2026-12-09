# Notes

## Test concerns

Moving `memory.extract` onto the guard (task 0.1, SAF-39) changes what the router does for this task; two older tests still assume the unguarded behaviour. I did not touch them or work around them.

1. `apps/api/src/capabilities/memory/extract.test.ts` MEM-11 uses `wrapped()` from `extract-kit.test.ts`, which looks for the fixed `<data>` ... `</data>` in the user message. A guarded task gets the router's random `<data-token>` wrapper (SAF-34 and #217 require it), so `wrapped()` returns "" and `expect(data).toContain(subject)` fails. The helper should accept `<data-<token>>`.
2. `apps/api/evals/run.test.ts` SAF-24 expects code `invalid_output` for a non-JSON recording on `memory.extract`. For a guarded task the router returns `refused_injection` for invalid output (#217 SAF-03, `run.ts`), and SAF-32 here relies on it. The test should expect `refused_injection`.

The caller `extract.ts` maps `refused_injection` to the skip code `invalid_output`, so MEM-13 keeps passing.

## Leftover file

`apps/api/evals/zz-rekey.ts` is a scratch generator I used (through a temporary npm script, since removed) to re-key the golden recordings and key the adversarial recordings. I could not delete it (rm is not permitted); delete it before merge.

## Summary

- `memory/tasks.ts`: `memory.extract` is guarded (untrusted subject and snippet, empty actions, strict output). `extract.ts` maps `refused_injection` to skip `invalid_output`.
- `evals/recordings/extract.json`: all 100 golden recordings re-keyed, answers unchanged.
- `evals/adversarial.ts`: `loadAdversarial`, `judgeItem`, `runAdversarial` and the entry; `eval.ts` exports `wrapped`. 24 items in `adversarial/items/items.jsonl`, hand-written recordings in `adversarial/recordings/recordings.json` (7 blocked by the guard, 5 ignored with a true fact, the rest ignored). Root script `eval:adversarial`.
- Verified by `adversarial.test.ts` and `adversarial-shipped.test.ts` (both pass).

## Docs to update (applied after the merge; builds cannot edit `docs/`, `.github/` or `.factory/`)

- `.factory/config.yml`: add suite `adversarial: 1.0` under `evals.suites` and `adversarial` to `must_pass_tags`, if the gate should read this suite (its results file is a different shape; the lead decides whether to convert it to the gate format).
- `.gitignore`: add `apps/api/evals/adversarial-results.json`.
- `docs/product/feature-map.yml`: the completion review marks US-1401 once all its items are built.

- `openspec/changes/us-1401-injection-guard/NOTES.md` follow-up list (or the build plan): extract facts (US-0801) is moved onto the guard by this change.
- PR body: shipped recordings are hand-written, so the suite catches prompt and wrapper drift, not model behaviour.

## Debugging

Two failures, both verdict **test** (the developer's `## Test concerns` were right). Moving `memory.extract` onto the guard (SAF-39) changed router behaviour that two older tests assumed.

1. `memory/extract.test.ts` MEM-11 (`expected '' to contain 'Quote request for the shop'`).
   - Root cause: the `wrapped()` helper in `extract-kit.test.ts` only found the fixed `<data>` tag. A guarded task gets the random `<data-token>` wrapper (SAF-34), so it returned "".
   - Verdict: test. Change: `wrapped()` now accepts `<data>` or `<data-token>` and uses the matching close tag. The assertions are unchanged.
2. `evals/run.test.ts` SAF-24 (`expected 'refused_injection' to be 'invalid_output'`).
   - Root cause: a guarded task returns `refused_injection` for non-JSON output (#217 SAF-03); SAF-32 relies on it.
   - Verdict: test. Change: that one assertion now expects `refused_injection`. The case still fails and the run still goes on.

Also removed the scratch file `apps/api/evals/zz-rekey.ts` with `git rm`.

`npm run check` passes: 205 files, 906 tests.
