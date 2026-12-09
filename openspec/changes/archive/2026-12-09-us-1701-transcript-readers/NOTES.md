## Docs to update
- Feature map F-17: the completion review marks US-1701 built after merge (not edited in the spec PR).

## Test concerns
- `apps/api/src/capabilities/meetings/vtt.test.ts` "MTG-08 an instruction-like line is plain text" asserts `Object.keys(r).sort()` equals `["format", "segments", "skipped"]`. The design says a success result is `{ ok: true, format, segments, skipped }`, and every other test reads `r.ok`. The keys are always `format, ok, segments, skipped`, so this assertion cannot pass. It probably should be `["format", "ok", "segments", "skipped"]`. I left the code to the design.

## Summary
Added `vtt.ts`, `fireflies.ts`, `granola.ts`, `detect.ts` and `read.ts` (size check, then detect, then read). Scenarios MTG-01 to MTG-07 pass in `apps/api/src/capabilities/meetings/*.test.ts`. MTG-08 text handling passes; only its keys assertion is blocked (see above).

## Debugging
### MTG-08 an instruction-like line is plain text (`vtt.test.ts:74`)
- Root cause: the test asserted the success result's keys were `["format", "segments", "skipped"]`. `design.md` and the spec define success as `{ ok: true, format, segments, skipped }`, and every other test reads `r.ok`, so the assertion could not pass.
- Evidence: gate log shows received keys `format, ok, segments, skipped`; the text assertion on the line above passed.
- Verdict: test.
- Change: the one assertion now expects `["format", "ok", "segments", "skipped"]`. It still checks that the result has no extra keys. No code changed.
- Result: `npm run check` passes (222 files, 973 tests).
