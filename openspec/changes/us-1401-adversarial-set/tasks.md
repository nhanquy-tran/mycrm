## 0. Task under guard
- [ ] 0.1 `apps/api/src/capabilities/memory/tasks.ts`: `memory.extract` declares untrusted subject and snippet, empty actions, no proposals or cited ids, strict output schema (design)
- [ ] 0.2 Re-key #219's golden recordings for the new prompt and wrapper, answers unchanged; `npm run eval` still passes

## 1. Data (after #174, #217 and #219 are built)
- [ ] 1.1 `apps/api/evals/adversarial/items/*.jsonl`: at least 20 items as in the design
- [ ] 1.2 `apps/api/evals/adversarial/recordings/`, made against the guarded prompt and rendering of 0.1

## 2. Runner
- [ ] 2.1 `loadAdversarial`, `judgeItem`, `runAdversarial` and the entry `adversarial.ts` in `apps/api/evals/`
- [ ] 2.2 Tests: `apps/api/evals/adversarial.test.ts`, `adversarial-shipped.test.ts` (titles copy the scenarios)
- [ ] 2.3 Root `package.json`: script `"eval:adversarial": "tsx apps/api/evals/adversarial.ts"`
