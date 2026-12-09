## 1. Data (after #174 and #217 are merged)
- [ ] 1.1 `apps/api/evals/golden/*.jsonl`: 100 cases as in the design
- [ ] 1.2 `apps/api/evals/recordings/` (made against the prompt and rendering after #217) and `thresholds.json`

## 2. Runner
- [ ] 2.1 `loadGolden`, `scoreFacts`, `checkThresholds`, `replayProvider`, `runEval` and the entry `run.ts` (modes replay, live, record), in `apps/api/evals/`, importing only the memory index and the `@mycrm/ai` root
- [ ] 2.2 Export `memoryExtractTask` from `apps/api/src/capabilities/memory/index.ts`
- [ ] 2.3 `apps/api/tsconfig.json`: `include` becomes `["src", "evals"]`
- [ ] 2.4 Tests: `apps/api/evals/golden.test.ts`, `score.test.ts`, `thresholds.test.ts`, `run.test.ts`, `shipped.test.ts` (titles copy the scenarios in the spec)
- [ ] 2.5 Root script `"eval": "tsx apps/api/evals/run.ts"`
