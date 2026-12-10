# ADR-0016: End-to-end tests with Playwright against the Compose stack

Status: accepted (owner, 2026-12-10; build log decision 22 deferred it until an ADR)

## Context
Web tests render pages against stubbed clients and API tests call routes in-process. CI's `stack-smoke` only starts Compose and reads `/api/readyz`. No user journey has run through the built web app, nginx, the API and Postgres together.

## Decision
- **Tool:** Playwright (`@playwright/test`, root devDependency). Journeys live in `e2e/` as `*.e2e.ts`, outside the Vitest projects, with their own `tsconfig.json`.
- **Target:** the Docker Compose stack as shipped (`db`, `migrate`, `api`, `web`), never a dev server. `npm run e2e` runs against a running stack at `E2E_BASE_URL` (default the Compose web URL); `npm run e2e:stack` starts a separate Compose project with `--wait`, runs, and removes it with its volumes.
- **Scope:** a small set of journeys, 5 to 8, each a business outcome a person reaches in the UI (shell and sign-out, contacts and value history, companies and deals through the pipeline, an inbox approval with its audit event, CSV import with undo, viewer read-only, custom fields). Unit and route tests stay the main safety net; a journey is added only for a flow that crosses web, API and database.
- **No external services:** journeys need no Google, HubSpot or model provider. The API must not call one during a journey; data that would come from them (a proposal with evidence) is seeded in the database.
- **Browser:** Chromium only.
- **Names:** every journey names the requirement IDs it checks, like other tests (ADR-0008); `npm run trace` reads `*.e2e.ts` too.
- **Isolation:** each test creates a fresh random workspace and user, so tests run in parallel and in any order, against a stack that already holds data.
- **No production backdoors:** sign-in stays Google OAuth only. The test side seeds the user, workspace, membership and session rows as the database owner and sets the signed session cookie with the stack's `SESSION_SECRET`, exactly as `createSession` does. No route, flag or env var exists in production code for tests.
- **CI:** an `e2e` job on pull requests and pushes to main starts the stack, installs Chromium with its system dependencies, runs the journeys, and on failure uploads `playwright-report` and `test-results` (traces, screenshots) as an artifact and prints the Compose logs. Traces are kept on failure only (`retain-on-failure`); one retry in CI.
- **Assertions:** on what a person sees (role-based locators, no fixed sleeps) and, where it adds value, on the rows in the database.

## Consequences
- The e2e seed duplicates the session cookie format (HMAC labels `cookie` and `session`). If `createSession` changes, every journey fails at sign-in, which is the signal to update `e2e/support/seed.ts`.
- The seed writes as the database owner, so its rows are audited as `system`; the journeys' own writes go through the API as the signed-in person.
- The CI job adds a Docker build and a browser install (a few minutes) to every PR.
