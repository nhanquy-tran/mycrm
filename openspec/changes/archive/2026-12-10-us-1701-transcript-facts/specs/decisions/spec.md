## ADDED Requirements

### Requirement: MTG-45 Deleting a transcript also deletes the quotes copied into proposals
On transcript delete a decisions-owned definer function SHALL set `evidence_quote` null with `quote_removed_at` on that workspace's proposals citing the transcript and reject the `pending` ones with `source-removed`; decided ones keep their status. Such a proposal MUST NOT hold transcript text in `payload`. Other sources and workspaces MUST stay unchanged, and if the function fails (42501 included) the delete MUST roll back.

#### Scenario: MTG-45 pending proposals are rejected, decided ones lose their quote, and no transcript text remains
- **GIVEN** transcript T1 in workspace A with a pending and an approved `memory.facts` proposal citing it (each fact holding T1's id and a start second), a proposal citing a message with T1's id as source id, a proposal of workspace B with that source id, and transcript T2 that no proposal cites
- **WHEN** the uploader deletes T1 and T2, and then the table owner updates the approved proposal's `payload`
- **THEN** both deletes succeed without SQLSTATE 23514, the pending proposal is `rejected` with reason `source-removed` and the approved one stays `approved`, both have `evidence_quote` null and `quote_removed_at` set, neither `evidence_quote` nor `payload` of any proposal contains T1's segment text, the message and B proposals are unchanged, the audit rows hold no quote text, and the `payload` update fails with SQLSTATE 23514
- Test: `apps/api/src/capabilities/meetings/evidence-delete.db.test.ts`

#### Scenario: MTG-45 a function owner without bypass keeps the transcript and its quotes
- **GIVEN** a transcript with a pending proposal citing it, and the decisions function owned by a role with neither superuser nor `bypassrls`
- **WHEN** the uploader deletes the transcript
- **THEN** the delete fails with SQLSTATE 42501, and the transcript, its segments, its evidence and the pending proposal with its quote are unchanged
- Test: `apps/api/src/capabilities/meetings/evidence-delete.db.test.ts`
