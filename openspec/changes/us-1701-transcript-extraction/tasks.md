## memory
- [ ] `tasks.ts`: `extractTranscriptTask` with input and output validation (caps, no extra keys).
- [ ] `extract-transcript.ts`: `extractTranscriptFacts` and `transcriptContacts` (contacts, filter, admit, proposal or write, dedupe key); export from `index.ts`.
- [ ] `facts-write.ts`: accept `sourceType` and an optional start second; mail behaviour unchanged.
- [ ] `handler.ts`: kind `memory.transcript_facts` with the `for share` rebuild and `StaleProposalError`.

## meetings
- [ ] `routes.ts`: `POST /transcripts/:id/facts` with the answers in the design; export through `index.ts`; wire the router in `app.ts`.

## tests
- [ ] Test files as named in the scenarios, for example `extract-transcript.test.ts` and `facts.routes.db.test.ts`; the payload test asserts no transcript text.
