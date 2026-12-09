# Notes

## Docs to update

- `docs/platform-notes.md`: add "Fact evidence is a `field_values` row with field `fact:<predicate>`; only the value insert and the transaction lookup accept it, so history, person edits and the review queue do not see it (#174)."
- `docs/platform-notes.md`: add "A non-essential AI task never holds a capture item: a closed budget or refused admission resolves it without the AI result (#174)."

## Builder notes

- Build after #168 and #169 merge: `admit` comes from `decisions/index.ts` (#166), the proposal insert from #169.
- The concurrent-run test expects the loser to throw `ExtractionUnavailableError` (memory `conflict`) and its rerun to return `unchanged`.
- The MEM-11 test reads the wrapped data through one helper so #217 (injection guard) changes that helper only.
- This change owns the `internal_write` approval handler; later `internal_write` proposers add a payload kind to its dispatch (see design "Lead decisions").
- Use only requirement IDs MEM-10..19.
