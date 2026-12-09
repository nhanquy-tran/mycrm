## Docs to update

- `docs/product/feature-map.yml`: set US-0902 status after the build (the completion review adds it).

## Summary

- `ask` capability: `askQuestion` task, `retrieve` (stop-word OR tsquery, three searches in one workspace transaction, best 12), `answerQuestion` (admits `read` as agent first, masks addresses, 400-char hits, citation check), `POST /ask`; mounted in `app.ts` and `main.ts`; `AskAnswerView` in shared.
- Owners export `searchRecords`, `searchFacts`, `searchReleasedMail`. They take the prepared tsquery string (built in ask, where the stop-word list lives) instead of the raw question.
- Verified by `answer.test.ts` (ASK-03..06), `routes.test.ts` (ASK-07..09) and `retrieve.db.test.ts` (ASK-01, 02).
