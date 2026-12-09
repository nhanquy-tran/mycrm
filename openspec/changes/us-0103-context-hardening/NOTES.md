# Notes

## Summary
- `context.ts`: a failed rollback now releases the client with the error (the pool destroys it); otherwise `release()` with no argument; one release per call. A `commit` whose result command is `ROLLBACK` throws "transaction was rolled back at commit".
- Verified by the WSP-09 tests in `context.test.ts` (both release paths, silent-rollback commit). The WSP-01/03/04/07 scenarios were already in the tests and pass under `npm run check` and `npm run build`.

## Docs to update
None.
