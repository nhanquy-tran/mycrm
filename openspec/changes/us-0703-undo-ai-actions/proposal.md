Depends on: #169
Touches: decisions, packages/shared/src/index.ts, apps/api/src/capabilities/decisions/index.ts

Story: US-0703
Feature: F-07
Implements #171

# Undo any AI action and record who decided

## Why

US-0703: a member wants mistakes to be cheap. Approved proposals (#169) and `do_and_tell` actions both need an undo that runs once, is audited with the person, and refuses when the field changed afterwards.

## What changes

- A handler may return an inverse payload; it is stored on the proposal. `registerUndo` registers one undo function per action class.
- `recordDone` stores a `do_and_tell` action as a `done` proposal (with evidence, inverse and no human decider) so it shows in the inbox as done with undo.
- `POST /proposals/:id/undo` runs the undo function once in the workspace transaction, sets `undone` with `undone_by` and `undone_at`.
- A conflict (the field changed after the action) answers 409 `changed_since`.
- `ProposalView` gains `undoable`, `undone_by`, `undone_at`.

## Out of scope

- UI, a redo, undoing a `rejected` or `pending` proposal, undo of external sends (nothing to take back; those classes register no undo).
- Any real handler or undo function; later items register their own.
- Expiry of the undo window.
