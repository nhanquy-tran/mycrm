# Tasks

## 1. Tests first (each test title starts with its requirement ID; fake provider only, never the network)

- [ ] 1.1 `packages/ai/src/router/registry.test.ts`: AIR-01 (duplicate and incomplete declarations throw; unknown task returns `unknown_task` with no provider request).
- [ ] 1.2 `packages/ai/src/router/run.test.ts`: AIR-02 (valid run, invalid input), AIR-03 (invalid output), AIR-04 (provider error, timeout, resolver failure), AIR-05 (gate tier, denial, recorder start and finish failures), AIR-06 (input only inside `<data>`), with in-memory gate and recorder.
- [ ] 1.3 `packages/ai/src/router/fake-provider.test.ts`: AIR-07 (missing fixture names its key; fetch spy never called).
- [ ] 1.4 `packages/ai/src/router/lint-boundary.test.ts`: AIR-08 (ESLint `lintText` with the three file paths).
- [ ] 1.5 `packages/ai/src/router/fixtures/`: fixtures for the two test tasks used above (`classify-thread`, `summarize-deal`), declared in a test-only task file.

## 2. Package

- [ ] 2.1 `packages/ai/package.json` (`@mycrm/ai`, `exports: { ".": "./src/index.ts" }`, typecheck script), `tsconfig.json`, `vitest.config.ts` (project name `ai`); run `npm install` so the lockfile links the workspace. No third-party dependency.

## 3. Router (`packages/ai/src/router/`)

- [ ] 3.1 `types.ts`: tiers, data classes, autonomy classes, task spec, ports, result type.
- [ ] 3.2 `validate.ts`: plain validators (object, string, number, boolean, literal union, array, optional, nullable).
- [ ] 3.3 `registry.ts`: `defineTask` with registration checks.
- [ ] 3.4 `run.ts`: `createAiRouter` and the run order from design.md (timeout default 60 s).
- [ ] 3.5 `fake-provider.ts`: `createFakeProvider` with fixture keys and scripted failures.
- [ ] 3.6 `index.ts` for the capability and `packages/ai/src/index.ts` for the package.

## 4. Lint

- [ ] 4.1 `eslint.config.js`: `no-restricted-imports` and `no-restricted-syntax` for files outside `packages/ai/**`.

## 5. Finish

- [ ] 5.1 Run `npm run check` and fix all failures.
