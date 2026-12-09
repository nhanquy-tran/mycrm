# Notes: us-1301-ai-router

## Summary

- `packages/ai/src/router/`: implemented `validate.ts` (plain validators), `registry.ts` (`defineTask` throws on duplicate name, non-kebab name, empty data classes, empty purpose, non-positive token limit), `run.ts` (`createAiRouter`, run order from design.md, default 60 s timeout, every failure returns an error code with no provider text), `fake-provider.ts` (SHA-256 fixture keys, scripted `error` / `timeout` / `bad_json` failures, no network).
- `eslint.config.js`: outside `packages/ai/**`, `no-restricted-imports` for `@anthropic-ai/sdk`, `openai`, `ollama` (and subpaths) and `@mycrm/ai/src/*`; `no-restricted-syntax` for string and template literals naming `api.anthropic.com` / `api.openai.com`.
- `package-lock.json`: the workspace link for `@mycrm/ai` was added by `npm install`. The installed npm version also dropped some `libc` fields from optional native packages; that is noise, not a dependency change.

## Verification

- AIR-01 to AIR-08: `npx vitest run packages/ai` (4 files, 12 tests, all passing).
- `npm run lint`, `npm run typecheck` and `npm run build` pass.
- `npm run check` fails only in `apps/api/src/capabilities/workspaces/rls.test.ts` ("DATABASE_URL is required in CI"): that test needs a database and is not part of this change. All other test files pass.

## Deviations

- Task 1.5 asks for JSON files in `router/fixtures/`. The committed tests build fixtures in memory (`fixtureFor` in `test-tasks.ts`) and pass them to `createFakeProvider`, so no fixture files were needed and none were added.

## Test concerns

None.

## Debugging

### `apps/api/src/capabilities/workspaces/rls.test.ts` suite failure ("DATABASE_URL is required in CI")

- **Root cause:** the gate environment sets `CI` but not `DATABASE_URL`, and starts no Postgres. The test enables itself when either is set (line 8) and throws in `beforeAll` when `CI` is set without a URL (line 28). `.github/workflows/ci.yml` provides a `postgres` service and `DATABASE_URL`, so this only fails in the factory gate run.
- **Evidence:** `.factory/tmp/check.log` and `green.log`: all other 11 files pass (28 tests); `packages/ai` AIR-01 to AIR-08 pass (12/12, `green.log`). The failing file belongs to US-0101 (workspaces), is unchanged by this branch (`git status` lists no `apps/api` file), and imports nothing from `packages/ai`. Lint and typecheck report no errors in `check.log`.
- **Verdict:** neither code nor test is wrong for this change. It is an environment gap in the gate, not a defect in us-1301-ai-router. I changed no code and no test. Skipping or loosening the test would weaken a WSP-01..07 test, which the rules forbid.
- **Exact change:** none.
- **Open question for the factory owner:** should the gate run provide Postgres and `DATABASE_URL` (as `ci.yml` does), or run `npm run check` with the workspaces RLS suite excluded? The branch's PR CI run with the Postgres service is the authoritative result for this file.
- I did not re-run `npm run check` because nothing was changed and it would fail the same way without a database.

## Docs to update

- None.
