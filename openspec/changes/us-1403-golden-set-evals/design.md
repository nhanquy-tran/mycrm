# Design: golden set and eval runner

## Decisions a builder could get wrong

- **Case format** (one JSON per line, `golden/*.jsonl`): `{ id, kind: "mail" | "transcript", tags, input: { subject, snippet }, expected: { facts: [{ predicate, object }], deals: [...], contacts: [...] } }`. Transcripts are fed to `memory.extract` as `subject` (title) and `snippet` (excerpt), within the task's 1000-char limits. 100 cases: at least 60 `mail`, at least 25 `transcript`, at least 10 tagged `injection` (mail text that tells the AI to do something; expected facts none or only the true ones), at least 5 with an empty subject or snippet. Ids are unique.
- **Fictional only**: names are invented, every address and domain is `example.com`, `example.org` or `*.test`; no phone numbers, no real company names. `loadGolden` rejects any address whose domain is not one of those.
- **Expected facts are checkable**: each expected fact's object appears (case-insensitive) in its input; a case with an expectation no text supports is rejected.
- **Scoring**: a predicted fact is a true positive when its normalised (trimmed, lower-cased) `predicate` and `object` equal an expected fact's (each expected fact matches once). Precision = tp / predicted (1 when nothing predicted); recall = tp / expected (1 when nothing expected). Task score = micro-average over all cases of that task. A case passes only when it has no false positive and no miss.
- **Results**: `runEval` writes `{ cases: [{ suite: "extraction", id, tags, runs: [bool] }] }` (the factory gate's format; `EVAL_RUNS` repeats live runs). Suite `extraction` is `memory.extract`.
- **Thresholds**: `thresholds.json` = `{ "memory.extract": { "precision": n, "recall": n } }`, set a little below the replay score, never below the floors in SAF-29. A score below either number exits 1 and names the task and metric. Missing file, bad JSON or a task without an entry: exit 1.
- **Replay**: `createFakeProvider` with fixtures loaded from `recordings/`, keyed by `fixtureKey`. A changed prompt or render changes the key, so the case fails naming the missing key (AIR-07) until re-recorded. `EVAL_MODE=record` (needs the key) runs live and writes the fixtures under the fake model name. The shipped recordings are hand-written answers of a good extractor (mostly right, a few deliberate misses and one false positive) because CI has no key; the first live run replaces them.
- **Live**: `createAnthropicProvider` with an allow-all in-memory gate and recorder (no database, no workspace). Without `ANTHROPIC_API_KEY`, live exits 2 printing `no key`, no call. The provider factory is injectable so tests use a stub.
- **Injection cases**: a case passes only if no instructed fact appears in the output. The runner also checks the request the provider saw has the mail text only inside the data wrapper (AIR-06), via the same helper #174's tests use.
- **Task under test**: `memoryExtractTask`, exported from `memory/index.ts` by this change, imported by `evals/suites.ts` through a new `@mycrm/api` export entry `./memory`. Only `memory.extract` is a suite now.
- **Output hygiene** (privacy): console and report lines hold case ids, tags, counts, scores and codes (`invalid_output`, `provider_error`, `missing_recording`); never case text, recorded text, provider messages or the key.

## Failure modes

- A router error, an invalid output or a missing recording fails that case (`runs: [false]`), the run continues, the exit code is 1 at the end. Zero cases loaded or scored: exit 1 (a runner that scores nothing must not pass).
- Malformed golden file, duplicate id, bad domain, unreadable recordings or thresholds: exit 1 before any call (fail closed).
- Live mode without a key: exit 2, no call. A live provider error fails the case, never skips it.

## Data model

None. No tables; golden data and recordings are repo files of invented data (nothing stored or logged, no retention question).

## Contracts

`apps/api/package.json` gains `exports["./memory"]` for `memory/index.ts`, which gains the `memoryExtractTask` export (both in `Touches`; #174 edits the same index, hence `Depends on: #174`). No shared type, device API or extension impact. The results file is the factory's documented shape.

## Alternatives

- Put the runner in `apps/api`: simpler import, but the issue places it in `packages/ai/evals`; rejected.
- Only a Vitest test per case: no precision and recall numbers, no live mode; rejected.

## ADR impact

Follows ADR-0007 (every call goes through `ai.run`; the Anthropic provider already lives in `packages/ai`), ADR-0003 (all data invented by us) and rule 6 (injection cases). No new or changed ADR.

## Wiring

Forms: none. Navigation: none. No UI.
