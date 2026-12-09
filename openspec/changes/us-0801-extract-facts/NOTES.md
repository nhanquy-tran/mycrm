# Notes

## Docs to update

- `docs/platform-notes.md`: add "Fact evidence is a `field_values` row with field `fact:<predicate>`; it is not in `RECORD_FIELDS`, so history and person edits do not see it (#174)."

## Builder notes

- `NotAdmittedError` is exported by `records` once #168 is merged; build after it.
- Use only requirement IDs MEM-10..19.
