## 1. Data (after #217 and #219 are merged)
- [ ] 1.1 `apps/api/evals/adversarial/items/*.jsonl`: at least 20 items as in the design
- [ ] 1.2 `apps/api/evals/adversarial/recordings/`, made against the prompt and rendering after #217

## 2. Runner
- [ ] 2.1 `loadAdversarial`, `judgeItem`, `runAdversarial` and the entry `adversarial.ts` in `apps/api/evals/`
- [ ] 2.2 Tests: `apps/api/evals/adversarial.test.ts`, `adversarial-shipped.test.ts` (titles copy the scenarios)
- [ ] 2.3 Root `package.json`: script `"eval:adversarial": "tsx apps/api/evals/adversarial.ts"`
