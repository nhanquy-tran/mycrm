## 1. Data
- [ ] 1.1 `packages/ai/evals/golden/*.jsonl`: 100 cases as in the design
- [ ] 1.2 `packages/ai/evals/recordings/` and `thresholds.json`

## 2. Runner
- [ ] 2.1 `loadGolden`, `scoreFacts`, `checkThresholds`, `runEval` and the entry `run.ts` (modes replay, live, record)
- [ ] 2.2 Export `memoryExtractTask` from `memory/index.ts`; add the `./memory` export entry in `apps/api/package.json`
- [ ] 2.3 Tests: `packages/ai/evals/golden.test.ts`, `score.test.ts`, `thresholds.test.ts`, `run.test.ts`, `shipped.test.ts` (titles copy the scenarios in the spec)
- [ ] 2.4 Root script `"eval": "tsx packages/ai/evals/run.ts"`
