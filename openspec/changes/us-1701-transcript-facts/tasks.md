## Database
- [ ] Migration (next free number): `field_values.start_seconds`; `decisions_remove_transcript_proposal_quotes()` (`-- owner: decisions`, definer, empty `search_path`, 42501 unless the owner bypasses RLS, revoke from public) and its `after delete` trigger on `transcripts`. Do not replace `proposals_guard_transition` or `evidence_delete_for_source`.

## Evidence
- [ ] `store.ts`, `field-evidence.ts`, `routes.ts`, `packages/shared/src/index.ts`: accept, store and return the start second as `startSeconds`.

## Tests
- [ ] `apps/api/src/capabilities/evidence/start-seconds.db.test.ts` (new), `apps/api/src/capabilities/meetings/evidence-delete.db.test.ts` (extend).
