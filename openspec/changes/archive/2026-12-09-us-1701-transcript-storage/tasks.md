## Database
- [x] Migration (next free number): `transcripts`, `transcript_segments`, RLS, grants, audit triggers, `evidence_delete_for_source` and its `after delete` trigger on `transcripts`.
- [x] Add both tables to the isolation-harness fixtures.

## API (`apps/api/src/capabilities/meetings`)
- [x] `storeTranscript`, `getTranscript`, `listTranscripts`, `deleteTranscript` and the segments read.
- [x] `meetingRoutes`: the four routes with the statuses in `design.md`.
- [x] Tests in `apps/api/src/capabilities/meetings/`: `store.db.test.ts`, `routes.db.test.ts`, `purge.db.test.ts`, `delete.db.test.ts`, `evidence-delete.db.test.ts`.
- [x] Export from `index.ts`; mount in `apps/api/src/app.ts`.
