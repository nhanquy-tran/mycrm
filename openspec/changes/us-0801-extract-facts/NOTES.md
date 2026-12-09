# Notes

## Docs to update

- `docs/platform-notes.md`: add "Fact evidence is a `field_values` row with field `fact:<predicate>`; only the value insert and the transaction lookup accept it, so history, person edits and the review queue do not see it (#174)."
- `docs/platform-notes.md`: add "A non-essential AI task never holds a capture item: a closed budget or refused admission resolves it without the AI result (#174)."

## Builder notes

- Build after #168 and #169 merge: `admit` comes from `decisions/index.ts` (#166), the proposal insert from #169. Written against #169 as amended by PR #235 (the proposal insert requires an evidence quote; one handler per class).
- The history route hides `fact:` fields only because its field list is an allowlist (`evidence/routes.ts`); keep it one.
- Keep the `ExtractionUnavailableError` retry path covered next to the closed-budget case (MEM-16): during a provider outage the only cost bound is 3 attempts per item per lease plus the budget gate.
- The concurrent-run test expects the loser to throw `ExtractionUnavailableError` (memory `conflict`) and its rerun to return `unchanged`.
- The MEM-11 test reads the wrapped data through one helper so #217 (injection guard) changes that helper only.
- This change owns the `internal_write` approval handler; later `internal_write` proposers add a payload kind to its dispatch (see design "Lead decisions").
- Use only requirement IDs MEM-10..19.
