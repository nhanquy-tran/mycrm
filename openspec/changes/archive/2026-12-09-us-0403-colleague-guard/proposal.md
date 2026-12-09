Story: US-0403
Feature: F-04
Implements #74
Depends on: #73
Touches: entity-resolution

# Colleague guard: people at the same domain are never merged as one

## Why

US-0403: the CRM must not make silly mistakes. Two people at `acme.com` share a company but are two people. US-0401 keys a person by exact address; this change makes the rule explicit and testable, and gives merge suggestions (US-0402) a guard: a shared domain, or a shared name, is never evidence that two contacts are one person.

## What changes

- `colleagueGuard(addressesA, addressesB)` (pure, no database): returns `{ blocked: true, reason }` when the two contacts share no address but have addresses at one domain (free-mail domains included: two Gmail users are never the same person either); `{ blocked: false }` otherwise.
- Resolver behaviour pinned by scenarios: a display name never keys a person, so two colleagues named alike stay two contacts; a member-made contact without an email at the same company is never reused for a new address.

## Out of scope

- The merge suggestion itself, scores and UI (US-0402); merging existing duplicates.
- Any migration, route, UI or change to the `resolveParticipant` signature.
- Fuzzy name or alias matching.

## Impact

- New: `apps/api/src/capabilities/entity-resolution/colleague-guard.ts`, exported from `index.ts`, plus tests.
- No table, no `records` change, no shared-index edit.
