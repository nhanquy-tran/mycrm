## database
- [ ] Migration (next free number at build time): `meetings_read_cited_segments` (`-- owner: meetings`, definer, empty `search_path`, 42501 unless the owner bypasses RLS, workspace from `app.workspace_id`, `for share`, revoke from public, grant execute to `mycrm_app`). No grant or policy change on the transcript tables.

## memory
- [ ] `tasks.ts`: `extractTranscriptTask` with input and output validation (caps, no extra keys).
- [ ] `extract-transcript.ts`: `extractTranscriptFacts` and `transcriptContacts` (contacts, filter, admit, proposal or write, dedupe key); export from `index.ts`.
- [ ] `facts-write.ts`: accept a source type, a task name and an optional start second (today `sourceType: "message"` and `TASK_NAME = "memory.extract"` are fixed); `findValue` matches on source type as well as source id; mail behaviour unchanged.
- [ ] `handler.ts`: kind `memory.transcript_facts`: read through the definer function, rebuild the quote from offset and length, `StaleProposalError` on any mismatch.

## meetings
- [ ] `routes.ts`: `POST /transcripts/:id/facts` with the answers in the design; export through `index.ts`; wire the router in `app.ts`.

## tests
- [ ] Test files as named in the scenarios, for example `extract-transcript.test.ts` and `facts.routes.db.test.ts`; the payload test asserts no transcript text.
