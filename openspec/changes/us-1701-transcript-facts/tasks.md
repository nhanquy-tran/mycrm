## Evidence
- [ ] Migration: add `field_values.start_seconds`; replace `evidence_delete_for_source` to also remove proposal quotes.
- [ ] `store.ts`, `field-evidence.ts`, `routes.ts`, `packages/shared/src/records.ts`: accept, store and return the start second.

## Memory
- [ ] `tasks.ts`: add `transcriptFactsTask` (data class `transcript`).
- [ ] `facts-write.ts`, `handler.ts`: quote limit, source type and start second through `writeFacts` and the proposal payload.
- [ ] New `extract-transcript.ts`: `keepSupportedFacts`, `extractTranscriptFacts`; export from `index.ts`.

## Meetings
- [ ] `listTranscriptContacts`; `POST /transcripts/:id/facts` in `routes.ts`; export through `index.ts`.

## Tests
- [ ] `apps/api/src/capabilities/evidence/start-seconds.db.test.ts`, `apps/api/src/capabilities/memory/extract-transcript.test.ts`, `apps/api/src/capabilities/memory/extract-transcript.db.test.ts`, `apps/api/src/capabilities/meetings/facts.db.test.ts`, `apps/api/src/capabilities/meetings/evidence-delete.db.test.ts` (extend).
