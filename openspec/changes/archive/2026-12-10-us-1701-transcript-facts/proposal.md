Depends on: #302, #287, #314
Touches: evidence, decisions, packages/db/migrations, apps/api/src/capabilities/evidence/store.ts, apps/api/src/capabilities/evidence/field-evidence.ts, apps/api/src/capabilities/evidence/routes.ts, packages/shared/src/index.ts

# US-1701 (part a): evidence carries the minute, and a deleted transcript takes its proposal quotes with it

Story: US-1701 (F-17). Implements #304. Requirement IDs: MTG-37..48 (this part uses MTG-37 and MTG-45; the extraction route and proposals are a separate change).

## Why
Facts taken from a meeting (#304) must show the quote and the minute in the why? popover, and deleting a transcript must delete every quote taken from it (ADR-0013). Before the extraction can run, evidence needs a place for the minute, and proposals citing a transcript need the same quote deletion that #287 gives mail. This part is the database and evidence groundwork; the extraction route, the router task and the transcript proposals follow in a separate change that depends on this one.

## What changes
- Migration (next free number): nullable `field_values.start_seconds` (integer, at least 0). The evidence store accepts and returns it; `GET /evidence/value` and the `ai` history entries return it as `startSeconds` (`null` when none).
- Migration: a decisions-owned definer trigger function runs `after delete` on `transcripts` and, for proposals of that workspace with source type `transcript` and that transcript's id, sets `evidence_quote` to null with `quote_removed_at` and rejects the pending ones with reason `source-removed`. It uses the statements and the `proposals_guard_transition` exceptions of #287 (source-removed-quotes); no placeholder text, no delete of proposals, and `evidence` never writes `proposals`.
- Rule for every proposal that cites a transcript: its `payload` holds no transcript text (each fact stores the transcript id and the segment start second; the quote is rebuilt from the transcript when the proposal is approved).

## Out of scope
- The extraction itself: router task, `POST /transcripts/:id/facts`, admission, proposals and their approval handler (part b, separate issue).
- Showing the minute in the web popover or linking to the meeting page.
- Mail text in proposal payloads and mail quotes in `memory_facts` (#314, mail only).
- Transcript quotes in `memory_facts`: no code writes them before part b, so part b ships a memory-owned definer trigger on `transcripts` delete (same 42501 check, set-based) that removes them, and tests that transcript proposal payloads hold no transcript text.
